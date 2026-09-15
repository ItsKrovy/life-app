import { loadPlannerSettings } from "@/modules/savings/lib/planner-blob";
import { latestRevenue, survivalSnapshot } from "./revenue";
import { publishExpenseAdded } from "./realtime";
import { loadSpendData, saveSpendData } from "./spend-blob";
import { applySms, type IncomingSms } from "./sms";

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
    return {
      status: 200,
      json: { ok: false, skipped: "not a debit" },
    };
  }
  if (result.skipped === "unparsed") {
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
