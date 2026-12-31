import {
  mergeById,
  newerSide,
  pickScalar,
  sameJson,
  type MergeArgs,
  type NewerSide,
} from "@/lib/merge";
import {
  type AppData,
  type Budget,
  type CycleArchive,
  type Expense,
  type ExpenseBet,
  type RevenueConfig,
  getSpendCategories,
  isSavingsExpense,
  isSelfTaxExpense,
  usesDifferentSource,
} from "../types";
import { normalizeAppData, touch } from "./appData";
import { coalesceSelfTaxTransfers } from "./self-tax-transfer";
import { invertSpendable } from "./apply-expense";
import { spendableAmount } from "./savings";
import { normalizeBankTransactions, normalizeDailyBalances, refreshDailyBalances } from "./bank-ledger";
import { lifetimeExpenses } from "./archive";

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

function mergeExpenseChanges(
  args: MergeArgs<AppData>, expenses: Expense[], archives: CycleArchive[], newer: NewerSide,
) {
  const byId = (data: AppData | null) => new Map(data ? lifetimeExpenses(data).map((row) => [row.id, row]) : []);
  const base = byId(args.base);
  const local = byId(args.local);
  const remote = byId(args.remote);
  const localLiveIds = new Set(args.local.expenses.map(({ id }) => id));
  const remoteLiveIds = new Set(args.remote.expenses.map(({ id }) => id));
  const priorLiveIds = new Set(args.base?.expenses.map(({ id }) => id));
  const archivedIds = new Set(archives.flatMap((archive) => archive.expenses.map(({ id }) => id)));
  const moved = new Set<string>();
  const revisions = new Map<string, ExpenseBet | undefined>();
  const sourceChanges = new Map<string, Expense>();
  const allocated = new Map<string, Expense>();
  const refundDebits = new Set([args.base, args.local, args.remote].flatMap(data =>
    data?.bankRefundLinks?.map(link => link.id) ?? []));
  const refundCredits = new Set(args.remote.bankRefundLinks?.map(link => link.creditId));

  for (const [id, right] of remote) {
    const ancestor = base.get(id);
    if (right.smsKey && refundDebits.has(right.smsKey)) {
      // Only the server can link or unlink. Preserve unrelated concurrent edits
      // without resurrecting a manual cash credit, an old mark or a second claim.
      const left = local.get(id);
      allocated.set(id, left && ancestor && left.smsKey === right.smsKey ? {
        ...right,
        note: pickScalar(ancestor.note, left.note, right.note, newer),
        category: isSavingsExpense(left) || isSelfTaxExpense(left) ? right.category
          : pickScalar(ancestor.category, left.category, right.category, newer),
      } : right);
    } else if (right.financeAllocation || ancestor?.financeAllocation) {
      allocated.set(id, right);
    } else continue;
    if (priorLiveIds.has(id) && archivedIds.has(id) && (!localLiveIds.has(id) || !remoteLiveIds.has(id)))
      moved.add(id);
  }

  for (const [id, left] of local) {
    const right = remote.get(id);
    if (!right || allocated.has(id)) continue;
    const ancestor = base.get(id);
    if (ancestor && usesDifferentSource(left) !== usesDifferentSource(right)) {
      // A source-only edit can race a bill link, category edit or rollover. Keep both.
      const changed = usesDifferentSource(left) === usesDifferentSource(ancestor) ? right : left;
      const winner = pickScalar(
        { ...ancestor, differentSource: undefined },
        { ...left, differentSource: undefined },
        { ...right, differentSource: undefined },
        newer,
      );
      sourceChanges.set(id, { ...winner, differentSource: usesDifferentSource(changed) || undefined });
      if (priorLiveIds.has(id) && archivedIds.has(id) && (!localLiveIds.has(id) || !remoteLiveIds.has(id))) moved.add(id);
    }
    if (!ancestor?.bet && !left.bet && !right.bet) continue;
    // A rollover moves the expense even when the other device records an outcome.
    if (priorLiveIds.has(id) && archivedIds.has(id) && (!localLiveIds.has(id) || !remoteLiveIds.has(id))) moved.add(id);
    const preference = left.bet && right.bet ? newerSide(left.bet.updatedAt, right.bet.updatedAt) : newer;
    const preferred = preference === "local" ? left.bet : right.bet;
    if (!ancestor || sameJson(left.bet, right.bet)) revisions.set(id, preferred);
    else if (sameJson(left.bet, ancestor.bet)) revisions.set(id, right.bet);
    else if (sameJson(right.bet, ancestor.bet)) revisions.set(id, left.bet);
    else revisions.set(id, preferred);
  }

  const applyRevision = (row: Expense) => {
    const merged = allocated.get(row.id) ?? sourceChanges.get(row.id) ?? row;
    return revisions.has(row.id) ? { ...merged, bet: revisions.get(row.id) } : merged;
  };
  const available = (row: Expense) => !row.smsKey || !refundCredits.has(row.smsKey);
  const live = expenses.filter(row => !moved.has(row.id) && available(row)).map(applyRevision);
  const closed = archives.map((archive) => ({ ...archive, expenses: archive.expenses.filter(available).map(applyRevision) }));

  // Two offline devices can claim the same credit before either sees the
  // other's change. Keep the first confirmation and reopen the other request.
  const claims = new Map<string, { expenseId: string; at: string }>();
  for (const { id, bet } of new Map([...closed.flatMap((archive) => archive.expenses), ...live].map((row) => [row.id, row])).values()) {
    const receipt = bet?.workflow?.withdrawalTransactionId;
    if (!receipt || !bet || refundCredits.has(receipt)) continue;
    const confirmedAt = bet.workflow?.withdrawalConfirmedAt ?? bet.updatedAt;
    const existing = claims.get(receipt);
    if (!existing || confirmedAt < existing.at || (confirmedAt === existing.at && id < existing.expenseId)) {
      claims.set(receipt, { expenseId: id, at: confirmedAt });
    }
  }
  const unclaimDuplicate = (row: Expense): Expense => {
    const bet = row.bet;
    const workflow = bet?.workflow;
    const receipt = workflow?.withdrawalTransactionId;
    if (!bet || !workflow || !receipt || claims.get(receipt)?.expenseId === row.id) return row;
    return { ...row, bet: { ...bet, workflow: { ...workflow, withdrawalTransactionId: undefined, withdrawalConfirmedAt: undefined } } };
  };
  return {
    expenses: live.map(unclaimDuplicate),
    archives: closed.map((archive) => ({ ...archive, expenses: archive.expenses.map(unclaimDuplicate) })),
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

  const { expenses, archives } = mergeExpenseChanges(args,
    coalesceSelfTaxTransfers(sortExpenses(mergeById(base?.expenses ?? null, local.expenses, remote.expenses, newer))),
    mergeById(base?.archives ?? null, local.archives, remote.archives, newer), newer);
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
    const quickCommandAliases = pickScalar(ancestor.quickCommandAliases ?? [], left.quickCommandAliases ?? [], right.quickCommandAliases ?? [], newer);
    return {
      id: category.id,
      label: pickScalar(ancestor.label, left.label, right.label, newer),
      emoji: pickScalar(ancestor.emoji, left.emoji, right.emoji, newer),
      color: pickScalar(ancestor.color, left.color, right.color, newer),
      smsRemarks: pickScalar(ancestor.smsRemarks ?? [], left.smsRemarks ?? [], right.smsRemarks ?? [], newer),
      ...(quickCommandAliases.length ? { quickCommandAliases } : {}),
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
    incomeBetFlags: mergeById(base?.incomeBetFlags ?? null, local.incomeBetFlags ?? [], remote.incomeBetFlags ?? [], newer)
      .filter(flag => !flag.flagged || !remote.bankRefundLinks?.some(link => link.creditId === flag.id)),
    bankRefundLinks: remote.bankRefundLinks,
    bankCategoryLabels,
    // The server owns receipt ingestion and corrections. Cached edits must
    // neither remove a new receipt nor bring back a corrected duplicate.
    bankSwitch: remote.bankSwitch,
    bankTransactions: normalizeBankTransactions(remote.bankTransactions ?? base?.bankTransactions ?? local.bankTransactions),
    dailyBalances: normalizeDailyBalances(remote.dailyBalances ?? base?.dailyBalances ?? local.dailyBalances),
    pauseSavings: remote.pauseSavings ?? base?.pauseSavings ?? local.pauseSavings,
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
      smsSender: remote.bankSwitch && remote.bankSwitch.status !== "reverted" ? remote.bankSwitch.sender : pickScalar(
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
