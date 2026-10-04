import {
  mergeAdditiveNumber,
  mergeById,
  newerSide,
  pickScalar,
  type MergeArgs,
} from "@/lib/merge";
import {
  type AppData,
  type Budget,
  type Expense,
  type RevenueConfig,
  type SelfTax,
} from "../types";
import { normalizeAppData, touch } from "./appData";
import { isTaxableExpense, selfTaxOnAmount } from "./selfTax";

function sortExpenses(list: Expense[]): Expense[] {
  return [...list].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  );
}

function taxOn(expense: Expense, rate: number): number {
  if (expense.taxedAmount == null || !isTaxableExpense(expense)) return 0;
  return selfTaxOnAmount(expense.taxedAmount, rate);
}

/**
 * When there is no last-synced snapshot, start from the newer document's
 * accrued pot and add tax from expenses that only exist on the other side.
 */
function accruedWithoutBase(
  local: AppData,
  remote: AppData,
  newer: "local" | "remote",
  rate: number,
): number {
  const primary = newer === "local" ? local : remote;
  const other = newer === "local" ? remote : local;
  const primaryIds = new Set(primary.expenses.map((e) => e.id));
  let accrued = primary.selfTax.accrued;
  for (const expense of other.expenses) {
    if (primaryIds.has(expense.id)) continue;
    accrued += taxOn(expense, rate);
  }
  return Math.max(0, Math.round(accrued));
}

function mergeBudget(
  base: Budget | undefined,
  local: Budget,
  remote: Budget,
  newer: "local" | "remote",
): Budget {
  return {
    dailyLimit: pickScalar(base?.dailyLimit, local.dailyLimit, remote.dailyLimit, newer),
    monthlyLimit: pickScalar(
      base?.monthlyLimit,
      local.monthlyLimit,
      remote.monthlyLimit,
      newer,
    ),
    updatedAt: newer === "local" ? local.updatedAt : remote.updatedAt,
  };
}

function mergeRevenue(
  base: RevenueConfig | undefined,
  local: RevenueConfig,
  remote: RevenueConfig,
  newer: "local" | "remote",
): RevenueConfig {
  return {
    payday: pickScalar(base?.payday, local.payday, remote.payday, newer),
    entries: mergeById(
      base?.entries ?? null,
      local.entries,
      remote.entries,
      newer,
    ),
    endDate: pickScalar(base?.endDate, local.endDate, remote.endDate, newer),
    spendFrom: pickScalar(
      base?.spendFrom,
      local.spendFrom,
      remote.spendFrom,
      newer,
    ),
    setupMode: pickScalar(
      base?.setupMode,
      local.setupMode,
      remote.setupMode,
      newer,
    ),
    saveThisMonth: pickScalar(
      base?.saveThisMonth,
      local.saveThisMonth,
      remote.saveThisMonth,
      newer,
    ),
    savePercent: pickScalar(
      base?.savePercent,
      local.savePercent,
      remote.savePercent,
      newer,
    ),
    saveMinAmount: pickScalar(
      base?.saveMinAmount,
      local.saveMinAmount,
      remote.saveMinAmount,
      newer,
    ),
    selfTaxDeducted: pickScalar(
      base?.selfTaxDeducted,
      local.selfTaxDeducted,
      remote.selfTaxDeducted,
      newer,
    ),
    paydayKeep: pickScalar(
      base?.paydayKeep,
      local.paydayKeep,
      remote.paydayKeep,
      newer,
    ),
    absorbedSpend: pickScalar(
      base?.absorbedSpend,
      local.absorbedSpend,
      remote.absorbedSpend,
      newer,
    ),
    countSpendAfter: pickScalar(
      base?.countSpendAfter,
      local.countSpendAfter,
      remote.countSpendAfter,
      newer,
    ),
  };
}

function mergeSeenSmsKeys(
  base: string[] | undefined,
  local: string[] | undefined,
  remote: string[] | undefined,
): string[] | undefined {
  const keys = new Set<string>();
  for (const list of [base, local, remote]) {
    for (const key of list ?? []) {
      if (key) keys.add(key);
    }
  }
  if (keys.size === 0) return undefined;
  return [...keys].slice(-200);
}

function mergeSelfTax(
  args: MergeArgs<AppData>,
  rate: number,
  newer: "local" | "remote",
): SelfTax {
  if (!args.base) {
    return {
      rate,
      accrued: accruedWithoutBase(args.local, args.remote, newer, rate),
    };
  }
  return {
    rate,
    accrued: mergeAdditiveNumber(
      args.base.selfTax.accrued,
      args.local.selfTax.accrued,
      args.remote.selfTax.accrued,
    ),
  };
}

export function mergeAppData(args: MergeArgs<AppData>): AppData {
  const local = args.local;
  const remote = args.remote;
  const base = args.base;
  const newer = newerSide(
    args.localUpdatedAt ?? local.updatedAt,
    args.remoteUpdatedAt ?? remote.updatedAt,
  );

  const rate = pickScalar(
    base?.selfTax.rate,
    local.selfTax.rate,
    remote.selfTax.rate,
    newer,
  );

  const merged: AppData = {
    version: 1,
    // Only server SMS ingestion increments this lifetime counter. Cached copies
    // share those increments, so adding their deltas would count them twice.
    missingAmounts: Math.max(base?.missingAmounts ?? 0, local.missingAmounts ?? 0, remote.missingAmounts ?? 0),
    expenses: sortExpenses(
      mergeById(base?.expenses ?? null, local.expenses, remote.expenses, newer),
    ),
    budget: mergeBudget(base?.budget, local.budget, remote.budget, newer),
    settings: {
      currency: pickScalar(
        base?.settings.currency,
        local.settings.currency,
        remote.settings.currency,
        newer,
      ),
      trackingEnabled: pickScalar(
        base?.settings.trackingEnabled,
        local.settings.trackingEnabled,
        remote.settings.trackingEnabled,
        newer,
      ),
      smsSender: pickScalar(
        base?.settings.smsSender,
        local.settings.smsSender,
        remote.settings.smsSender,
        newer,
      ),
    },
    revenue: mergeRevenue(base?.revenue, local.revenue, remote.revenue, newer),
    selfTax: mergeSelfTax(args, rate, newer),
    loans: mergeById(base?.loans ?? null, local.loans, remote.loans, newer),
    wishes: mergeById(base?.wishes ?? null, local.wishes, remote.wishes, newer),
    archives: mergeById(
      base?.archives ?? null,
      local.archives,
      remote.archives,
      newer,
    ),
    seenSmsKeys: mergeSeenSmsKeys(
      base?.seenSmsKeys,
      local.seenSmsKeys,
      remote.seenSmsKeys,
    ),
    updatedAt:
      newer === "local"
        ? local.updatedAt
        : remote.updatedAt,
  };

  return touch(normalizeAppData(merged));
}
