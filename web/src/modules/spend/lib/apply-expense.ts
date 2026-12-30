import { startOfDay } from "date-fns";
import {
  canEditExpenseSource,
  type AppData,
  type CategoryId,
  type Expense,
  type ExpenseKind,
} from "../types";
import {
  latestRevenue,
  recalculateHardLimit,
  resolveEndDate,
  resolveSpendFrom,
} from "./revenue";
import { absorbedSpend, selfTaxDeducted, spendableAmount } from "./savings";
import { cashSpentInWindow } from "./stats";

export function addExpense(
  data: AppData,
  input: {
    amount: number;
    category: CategoryId;
    note: string;
    date: string;
    id?: string;
    createdAt?: string;
    smsKey?: string;
    differentSource?: boolean;
    kind?: Exclude<ExpenseKind, "self_tax">;
    billId?: string;
    billOccurrenceId?: string;
  },
  now = new Date(),
): { data: AppData; expense: Expense } {
  if (input.category === "self_tax") throw new Error("Хувийн хуримтлалын хуучин ангиллыг ашиглах боломжгүй болсон.");
  const kind =
    input.kind ??
    (input.category === "savings" ? "savings" : undefined);
  const expense: Expense = {
    id: input.id ?? crypto.randomUUID(),
    amount: input.amount,
    category: input.category,
    note: input.note.trim(),
    date: input.date,
    createdAt: input.createdAt ?? now.toISOString(),
    smsKey: input.smsKey,
    ...(input.differentSource === true && !input.smsKey ? { differentSource: true } : {}),
    ...(kind ? { kind } : {}),
    ...(kind === "reserved" && input.billId ? { billId: input.billId } : {}),
    ...(kind === "reserved" && input.billOccurrenceId
      ? { billOccurrenceId: input.billOccurrenceId }
      : {}),
  };
  return {
    data: {
      ...data,
      expenses: [expense, ...data.expenses],
    },
    expense,
  };
}

/** Omitted means the editor did not change the source. Preserve concurrent edits. */
export function withExpenseSource(expense: Expense, differentSource?: boolean): Expense {
  if (differentSource === undefined) return expense;
  if (!canEditExpenseSource(expense)) throw new Error("Энэ зарлагын эх үүсвэрийг өөрчлөх боломжгүй.");
  const next = { ...expense };
  if (differentSource) next.differentSource = true;
  else delete next.differentSource;
  return next;
}

/**
 * Invert spendableAmount: find a cycle-start amount whose spendable
 * pot is as close as possible to `targetSpendable`.
 */
export function invertSpendable(
  targetSpendable: number,
  config: AppData["revenue"],
): number {
  const target = Math.max(0, Math.round(targetSpendable));
  const deducted = selfTaxDeducted(config);
  if (!config.saveThisMonth) return target + deducted;

  const hiBound = Math.max(target + deducted, 1) * 4 + 1_000;
  let lo = 0;
  let hi = hiBound;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (spendableAmount(mid, config) < target) lo = mid + 1;
    else hi = mid;
  }
  const candidate = lo;
  const prev = Math.max(0, candidate - 1);
  const dCand = Math.abs(spendableAmount(candidate, config) - target);
  const dPrev = Math.abs(spendableAmount(prev, config) - target);
  return dPrev < dCand ? prev : candidate;
}

export type RetargetOptions = {
  /** Bank reconciliation only: known cash change absent from spending totals. */
  expectedBankChange?: number;
};

/**
 * Patch the latest revenue entry so survival remaining equals `remainingTarget`.
 * Does not start a new cycle.
 */
export function retargetStartBalance(
  data: AppData,
  remainingTarget: number,
  now = new Date(),
  opts?: RetargetOptions,
): AppData {
  const entry = latestRevenue(data.revenue);
  if (!entry || !data.revenue.endDate) return data;

  const today = startOfDay(now);
  const end = resolveEndDate(data.revenue, now);
  if (end && end < today) return data;

  const from = resolveSpendFrom(data.revenue, data.expenses, today);
  const spent = cashSpentInWindow(
    data.expenses,
    data.revenue,
    from,
    today,
  );
  const absorbed = absorbedSpend(data.revenue);
  const remaining = spendableAmount(entry.amount, data.revenue) - absorbed - spent;
  const target = Math.max(0, Math.round(remainingTarget));
  // Any fresh bank receipt establishes cash, even when a previous credit
  // was missed. Local reclassifications still cannot invent an increase.
  if (opts?.expectedBankChange === undefined && target > remaining + 1) return data;

  const amount = invertSpendable(target + spent + absorbed, data.revenue);
  const entries = data.revenue.entries.map((row) =>
    row.id === entry.id ? { ...row, amount } : row,
  );
  const revenue = { ...data.revenue, entries };
  const missing = opts?.expectedBankChange === undefined
    ? 0
    : Math.max(0, Math.round(remaining + opts.expectedBankChange - target));
  return { ...data, revenue, missingAmounts: (data.missingAmounts ?? 0) + missing };
}

/**
 * Rebuild the hard daily limit from remaining cash ÷ days left.
 * Used after a credit or a skipped SMS that moved the bank balance
 * without logging spend, so recovery days follow the new cap.
 */
export function reconfigureLimitsFromRemaining(
  data: AppData,
  now = new Date(),
): AppData {
  const entry = latestRevenue(data.revenue);
  if (!entry || !data.revenue.endDate) return data;
  const dailyLimit = recalculateHardLimit(
    entry.amount,
    data.revenue.endDate,
    data.revenue,
    data.expenses,
    now,
  );
  if (dailyLimit === data.budget.dailyLimit) return data;
  return {
    ...data,
    budget: {
      ...data.budget,
      dailyLimit,
      updatedAt: now.toISOString(),
    },
  };
}

/** Match remaining to the bank, then optionally rebuild the daily limit. */
export function applyBankBalance(
  data: AppData,
  remainingTarget: number,
  now = new Date(),
  opts?: RetargetOptions & { reconfigureLimits?: boolean },
): AppData {
  let next = retargetStartBalance(data, remainingTarget, now, opts);
  if (opts?.reconfigureLimits) {
    next = reconfigureLimitsFromRemaining(next, now);
  }
  return next;
}
