import {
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
  getSpendCategories,
} from "../types";
import { normalizeAppData, touch } from "./appData";
import { coalesceSelfTaxTransfers } from "./self-tax-transfer";
import { invertSpendable } from "./apply-expense";
import { spendableAmount } from "./savings";
import { normalizeBankTransactions, normalizeDailyBalances, refreshDailyBalances } from "./bank-ledger";

function sortExpenses(list: Expense[]): Expense[] {
  return [...list].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  );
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
      base ? base.selfTaxDeducted ?? 0 : undefined,
      local.selfTaxDeducted ?? 0,
      remote.selfTaxDeducted ?? 0,
      newer,
    ),
    selfTaxDue: undefined,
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

export function mergeAppData(args: MergeArgs<AppData>): AppData {
  const local = args.local;
  const remote = args.remote;
  const base = args.base;
  const newer = newerSide(
    args.localUpdatedAt ?? local.updatedAt,
    args.remoteUpdatedAt ?? remote.updatedAt,
  );

  const expenses = coalesceSelfTaxTransfers(sortExpenses(
    mergeById(base?.expenses ?? null, local.expenses, remote.expenses, newer),
  ));
  const archives = mergeById(base?.archives ?? null, local.archives, remote.archives, newer);
  const bankCategoryLabels = mergeById(base?.bankCategoryLabels ?? null,
    local.bankCategoryLabels ?? [], remote.bankCategoryLabels ?? [], newer);
  const baseCategories = base ? getSpendCategories(base.settings) : null;
  const localCategories = getSpendCategories(local.settings);
  const remoteCategories = getSpendCategories(remote.settings);
  const categories = local.settings.categories || remote.settings.categories ? mergeById(
    baseCategories, localCategories, remoteCategories, newer,
  ).map((category) => {
    const ancestor = baseCategories?.find((item) => item.id === category.id);
    const left = localCategories.find((item) => item.id === category.id);
    const right = remoteCategories.find((item) => item.id === category.id);
    if (!ancestor || !left || !right) return category;
    return {
      id: category.id,
      label: pickScalar(ancestor.label, left.label, right.label, newer),
      emoji: pickScalar(ancestor.emoji, left.emoji, right.emoji, newer),
      color: pickScalar(ancestor.color, left.color, right.color, newer),
      smsRemarks: pickScalar(ancestor.smsRemarks ?? [], left.smsRemarks ?? [], right.smsRemarks ?? [], newer),
    };
  }) : undefined;
  // A category can be removed while another device receives its first SMS.
  // Retain the label whenever the merged history still references that category.
  if (categories) {
    const used = new Set([...expenses, ...archives.flatMap((archive) => archive.expenses)].map((expense) => expense.category));
    for (const label of bankCategoryLabels) used.add(label.category);
    for (const category of [...localCategories, ...remoteCategories, ...(baseCategories ?? [])]) {
      if (used.has(category.id) && !categories.some((item) => item.id === category.id)) categories.push(category);
    }
  }
  const merged: AppData = {
    version: 1,
    // Only server SMS ingestion increments this lifetime counter. Cached copies
    // share those increments, so adding their deltas would count them twice.
    missingAmounts: Math.max(base?.missingAmounts ?? 0, local.missingAmounts ?? 0, remote.missingAmounts ?? 0),
    expenses,
    incomeBetFlags: mergeById(base?.incomeBetFlags ?? null, local.incomeBetFlags ?? [], remote.incomeBetFlags ?? [], newer),
    bankCategoryLabels,
    // The server owns receipt ingestion and corrections. Cached edits must
    // neither remove a new receipt nor bring back a corrected duplicate.
    bankTransactions: normalizeBankTransactions(remote.bankTransactions ?? base?.bankTransactions ?? local.bankTransactions),
    dailyBalances: normalizeDailyBalances(remote.dailyBalances ?? base?.dailyBalances ?? local.dailyBalances),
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
        base ? base.settings.smsSender ?? null : undefined,
        local.settings.smsSender ?? null,
        remote.settings.smsSender ?? null,
        newer,
      ) ?? undefined,
      categories,
    },
    revenue: mergeRevenue(base?.revenue, local.revenue, remote.revenue, newer),
    selfTax: { accrued: 0, rate: 0 },
    loans: mergeById(base?.loans ?? null, local.loans, remote.loans, newer),
    wishes: mergeById(base?.wishes ?? null, local.wishes, remote.wishes, newer),
    archives,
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

  // A bank-first copy already retargeted cash for the SMS. A confirmation-first
  // copy reserves it via selfTaxDeducted. Merging must remove the cash only once.
  merged.revenue.entries = merged.revenue.entries.map((entry) => {
    const localEntry = local.revenue.entries.find((e) => e.id === entry.id);
    const remoteEntry = remote.revenue.entries.find((e) => e.id === entry.id);
    if (!localEntry || !remoteEntry || localEntry.amount === remoteEntry.amount) return entry;
    const source = entry.amount === remoteEntry.amount ? remote : local;
    const alreadyBanked = expenses.filter((e) => e.selfTaxReceiptId && e.revenueEntryId === entry.id
      && e.smsKey && source.expenses.some((bank) => bank.smsKey === e.smsKey && !bank.revenueEntryId));
    const adjustment = alreadyBanked.reduce((sum, e) => sum + e.amount, 0);
    return adjustment ? { ...entry, amount: invertSpendable(
      spendableAmount(entry.amount, merged.revenue) + adjustment, merged.revenue,
    ) } : entry;
  });
  merged.dailyBalances = refreshDailyBalances(merged.bankTransactions ?? [], merged.dailyBalances ?? [], merged.updatedAt);
  return touch(normalizeAppData(merged));
}
