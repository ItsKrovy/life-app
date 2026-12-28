import { switchPayload } from "./bank-switch.server";
import { coordinatorEnabled } from "@/lib/coordinator-client";
import { modifyDocument } from "@/lib/db/storage";
import { readSubscriptionsData, subscriptionsFromPayload } from "@/modules/subscriptions/lib/blob";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import { projectSubscriptions } from "@/modules/subscriptions/lib/projection";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { matchBillCharge } from "@/modules/subscriptions/lib/reserve";
import { parseDebit } from "./sms";
import { createDefaultAppData, type AppData } from "../types";
import {
  diffActionLogs,
  liveCycleId,
  smsActionLog,
  type ActionLogEntry,
} from "./action-log";
import { appendActionLogs } from "./action-log-blob";
import { SPEND_BLOB_PATH } from "./paths";
import { latestRevenue, survivalSnapshot } from "./revenue";
import { spendDataFromDocument } from "./spend-blob";
import {
  applySms,
  smsKeyFromMessage,
  type ApplySmsResult,
  type IncomingSms,
  type SmsIngestSource,
} from "./sms";

type SmsIngestWrite = {
  current: AppData;
  result: ApplySmsResult;
  saved: boolean;
};

export type IngestSmsJson = {
  ok: boolean;
  duplicate?: boolean;
  skipped?: string | null;
  startedCycle?: boolean;
  expenseId?: string | null;
  transactionId?: string | null;
  direction?: "income" | "expense";
  amount?: number | null;
  remaining?: number;
  error?: string;
};

export async function ingestBankSms(
  body: IncomingSms,
  now: Date,
  source: SmsIngestSource = "relay",
): Promise<{ status: number; json: IngestSmsJson }> {
  const message = (body.message ?? "").trim();
  if (!message) {
    return { status: 400, json: { ok: false, error: "missing message" } };
  }

  // Lock the spend row so two deliveries of one SMS cannot each insert
  // their own id. The last unlocked save used to keep one row on the server
  // and publish both, which the phone then showed as copies.
  const parsedDebit = parseDebit(message);
  let subscriptions = await readSubscriptionsData().catch(() => createDefaultSubscriptionsData());
  if (parsedDebit && subscriptions.bills.some((bill) => bill.currency && bill.currency !== "MNT")) {
    subscriptions = await projectSubscriptions(subscriptions);
  }
  const bill = parsedDebit?.remarks.trim()
    ? matchBillCharge(
        subscriptions,
        parsedDebit.remarks,
        parsedDebit.amount,
        parsedDebit.date,
      )
    : null;
  const outcome = await modifyDocument<SmsIngestWrite>(SPEND_BLOB_PATH, (row) => {
    const current = row
      ? spendDataFromDocument(row.payload)
      : createDefaultAppData();
    const receivedAt = new Date();
    // An inbox recovery requested before undo must never become a normal debit.
    if ((body.bankSwitchId != null || body.bankSwitchCorrectionId != null) && (current.bankSwitch?.status !== "pending" ||
        current.bankSwitch.id !== body.bankSwitchId || (body.bankSwitchCorrectionId != null &&
          body.bankSwitchCorrectionId !== current.bankSwitch.correction?.id))) {
      return { save: null, value: { current, saved: false as const,
        result: { data: current, expense: null, duplicate: false, skipped: "inactive_bank" as const } } };
    }
    const result = applySms(current, message, now, bill, body.timestamp, receivedAt, source, body.number || body.sender, body.bankSwitchId);
    // not_debit / unparsed return the same object and must not be rewritten.
    if (result.duplicate || result.data === current) {
      return { save: null, value: { current, result, saved: false as const } };
    }
    const updatedAt = receivedAt;
    if (result.skipped === "bank_switch") {
      return {
        save: { payload: switchPayload(row!.payload, result.data.bankSwitch!, updatedAt), updatedAt },
        value: { current, result, saved: true as const },
      };
    }
    result.data = { ...result.data, updatedAt: updatedAt.toISOString() };
    return {
      save: {
        payload: { updatedAt: updatedAt.toISOString(), data: result.data },
        updatedAt,
      },
      value: { current, result, saved: true as const },
    };
  }, "sms");
  const { current, result } = outcome;
  if (result.skipped === "defer")
    return { status: 409, json: { ok: false, error: "bank_switch_pending" } };
  if (result.skipped === "inactive_bank" || result.skipped === "bank_switch")
    return { status: 200, json: { ok: true, skipped: result.skipped, duplicate: result.duplicate, startedCycle: false } };
  if (outcome.saved && result.billPayment) {
    const payment = result.billPayment;
    try {
      await modifyDocument("subscriptions/data.json", (row) => {
        const payload = row?.payload;
        const currentBills = subscriptionsFromPayload(payload);
        const next = recordPayment(
          currentBills,
          payment.billId,
          payment.amount,
          payment.paidOn,
          payment.dueDate,
        );
        if (next === currentBills) return { save: null, value: next };
        const updatedAt = new Date();
        return {
          save: { payload: { updatedAt: updatedAt.toISOString(), data: next }, updatedAt },
          value: next,
        };
      });
    } catch (error) {
      // The spend row is already saved. A bill-document failure must not
      // make the bank delivery look like the debit was lost.
      console.error("Bill payment after SMS ingest failed", error);
    }
  }

  if (result.skipped === "not_debit") {
    await logSmsIngest(current, result, message, now, "skipped", body.timestamp);
    return {
      status: 200,
      json: { ok: false, skipped: "not a debit" },
    };
  }
  if (result.skipped === "unparsed" && !result.transaction) {
    await logSmsIngest(current, result, message, now, "skipped", body.timestamp);
    return {
      status: 200,
      json: { ok: false, skipped: "unparsed" },
    };
  }

  await logSmsIngest(
    current,
    result,
    message,
    now,
    result.duplicate ? "duplicate" : result.transaction ? "ok" : result.skipped ? "skipped" : "ok",
    body.timestamp,
  );

  const snap = survivalSnapshot(result.data.revenue, result.data.expenses, now, result.data);
  return {
    status: 200,
    json: {
      ok: true,
      duplicate: result.duplicate,
      skipped: result.skipped ?? null,
      startedCycle: Boolean(result.startedCycle),
      expenseId: result.expense?.id ?? null,
      transactionId: result.transaction?.id ?? null,
      direction: result.transaction?.direction,
      amount:
        result.transaction?.amount ?? result.expense?.amount ??
        (result.startedCycle
          ? Math.round(latestRevenue(result.data.revenue)?.amount ?? 0)
          : result.skipped === "credit"
            ? Math.round(snap.remaining)
            : null),
      remaining: snap.remaining,
    },
  };
}

async function logSmsIngest(
  previous: AppData,
  result: ReturnType<typeof applySms>,
  message: string,
  now: Date,
  outcome: "ok" | "duplicate" | "skipped",
  timestamp?: string,
): Promise<void> {
  try {
    const at = now.toISOString();
    const entries: ActionLogEntry[] = [];
    if (!coordinatorEnabled() && outcome !== "duplicate" && result.data !== previous) {
      entries.push(
        ...diffActionLogs(previous, result.data, { source: "sms", at }),
      );
    }
    const snap = survivalSnapshot(
      result.data.revenue,
      result.data.expenses,
      now,
      result.data,
    );
    entries.push(
      smsActionLog({
        at,
        smsKey: result.transaction?.id ?? smsKeyFromMessage(message, timestamp),
        cycleId: liveCycleId(result.data) ?? liveCycleId(previous),
        outcome,
        skipped: result.skipped ?? null,
        startedCycle: Boolean(result.startedCycle),
        amount:
          result.transaction?.amount ?? result.expense?.amount ??
          (result.startedCycle
            ? latestRevenue(result.data.revenue)?.amount ?? null
            : null),
        remaining: snap.remaining,
      }),
    );
    await appendActionLogs(entries);
  } catch (error) {
    console.error("Action log after SMS ingest failed", error);
  }
}
