import { loadPlannerSettings } from "@/modules/savings/lib/planner-blob";
import {
  diffActionLogs,
  liveCycleId,
  smsActionLog,
  type ActionLogEntry,
} from "./action-log";
import { appendActionLogs } from "./action-log-blob";
import { latestRevenue, survivalSnapshot } from "./revenue";
import { publishExpenseAdded } from "./realtime";
import { loadSpendData, saveSpendData } from "./spend-blob";
import { applySms, smsKeyFromMessage, type IncomingSms } from "./sms";

export type IngestSmsJson = {
  ok: boolean;
  duplicate?: boolean;
  skipped?: string | null;
  startedCycle?: boolean;
  expenseId?: string | null;
  amount?: number | null;
  remaining?: number;
  error?: string;
};

export async function ingestBankSms(
  body: IncomingSms,
  now: Date,
): Promise<{ status: number; json: IngestSmsJson }> {
  const message = (body.message ?? "").trim();
  if (!message) {
    return { status: 400, json: { ok: false, error: "missing message" } };
  }

  const current = await loadSpendData();
  const result = applySms(current, message, now);
  if (result.skipped === "not_debit") {
    await logSmsIngest(current, result, message, now, "skipped");
    return {
      status: 200,
      json: { ok: false, skipped: "not a debit" },
    };
  }
  if (result.skipped === "unparsed") {
    await logSmsIngest(current, result, message, now, "skipped");
    return {
      status: 200,
      json: { ok: false, skipped: "unparsed" },
    };
  }

  if (!result.duplicate) {
    await saveSpendData(result.data);
    const addedNew =
      !result.skipped &&
      Boolean(result.expense) &&
      result.data.expenses.length > current.expenses.length;
    const savings = await loadPlannerSettings();
    await publishExpenseAdded(result.data, {
      addedExpenses: addedNew && result.expense ? [result.expense] : [],
      savings,
      now,
    });
  }
  await logSmsIngest(
    current,
    result,
    message,
    now,
    result.duplicate ? "duplicate" : result.skipped ? "skipped" : "ok",
  );

  const snap = survivalSnapshot(result.data.revenue, result.data.expenses, now);
  return {
    status: 200,
    json: {
      ok: true,
      duplicate: result.duplicate,
      skipped: result.skipped ?? null,
      startedCycle: Boolean(result.startedCycle),
      expenseId: result.expense?.id ?? null,
      amount:
        result.expense?.amount ??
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
  previous: Awaited<ReturnType<typeof loadSpendData>>,
  result: ReturnType<typeof applySms>,
  message: string,
  now: Date,
  outcome: "ok" | "duplicate" | "skipped",
): Promise<void> {
  try {
    const at = now.toISOString();
    const entries: ActionLogEntry[] = [];
    if (outcome !== "duplicate" && result.data !== previous) {
      entries.push(
        ...diffActionLogs(previous, result.data, { source: "sms", at }),
      );
    }
    const snap = survivalSnapshot(
      result.data.revenue,
      result.data.expenses,
      now,
    );
    entries.push(
      smsActionLog({
        at,
        smsKey: smsKeyFromMessage(message),
        cycleId: liveCycleId(result.data) ?? liveCycleId(previous),
        outcome,
        skipped: result.skipped ?? null,
        startedCycle: Boolean(result.startedCycle),
        amount:
          result.expense?.amount ??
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
