import { lifetimeExpenses } from "../../modules/spend/lib/archive";
import { dedupeExpenses } from "../../modules/spend/lib/appData";
import { coalesceSelfTaxTransfers } from "../../modules/spend/lib/self-tax-transfer";
import { compareBankTransactions } from "../../modules/spend/lib/bank-ledger";
import { normalizeBankRefundLinks } from "../../modules/spend/lib/bank-refund";
import { activeLoans, loanRemaining, sortByDueDate } from "../../modules/spend/lib/loans";
import { getCategories, getCategory, isLoanPaymentExpense, isRecoveryIncome, isReservedExpense, isSavingsExpense, isSelfTaxExpense, type Expense } from "../../modules/spend/types";
import { billAmount, projectedOccurrences } from "../../modules/subscriptions/lib/calc";
import { billOriginalAmount } from "../../modules/subscriptions/lib/discount";
import { calculateMonthlyAccrual } from "../../modules/savings/lib/interest-accrual";
import { calendarDateInTimeZone } from "../timezone";
import { contains, shiftDate, type DateRange, type ReportPeriod } from "./periods";
import type { Comparison, ReportFacts, ReportSources, Totals } from "./types";

export function minor(value: number): number {
  const result = Math.round((value + Math.sign(value) * Number.EPSILON) * 100);
  if (!Number.isFinite(value) || !Number.isSafeInteger(result)) throw new Error("invalid_financial_amount");
  return result;
}
const sum = (values: number[]) => values.reduce((a, b) => {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new Error("financial_total_overflow");
  return result;
}, 0);
const countDays = (r: DateRange) => Math.round((Date.parse(r.endExclusive) - Date.parse(r.start)) / 86400000);
const amount = (rows: { amount: number }[]) => sum(rows.map(r => minor(r.amount)));
export const money = (value: number, currency = "MNT") => `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100)} ${currency}`;
const cutoffIncludes = (timestamp: string | undefined, cutoff: string) => !timestamp || !Number.isFinite(Date.parse(timestamp)) || Date.parse(timestamp) <= Date.parse(cutoff);
const occurrence = (id: string, date: string) => JSON.stringify([id, date]);

export function reportCategoryLabel(facts: ReportFacts, id: string): string {
  const labels = facts.categoryLabels;
  return labels && Object.hasOwn(labels, id) ? labels[id]! : getCategory(id).label;
}

function uniqueExpenses(s: ReportSources): Expense[] {
  const seen = new Set<string>();
  return coalesceSelfTaxTransfers(dedupeExpenses(lifetimeExpenses(s.spend))).filter(e => {
    const key = e.billOccurrenceId ?? e.selfTaxReceiptId;
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

/** Only a budget whose revision predates a day is usable for that day. */
function historicalBudget(s: ReportSources, range: DateRange, timezone: string): number | null {
  const candidates = [...s.spend.archives.map(a => a.budget), s.spend.budget];
  const limits: number[] = [];
  for (let date = range.start; date < range.endExclusive; date = shiftDate(date, 1)) {
    const applicable = candidates.filter(b => b.dailyLimit > 0 && Number.isFinite(Date.parse(b.updatedAt)) &&
      calendarDateInTimeZone(timezone, new Date(b.updatedAt)) < date)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).at(-1);
    // A later revision on this day means neither value is a known full-day budget.
    if (!applicable || candidates.some(b => Number.isFinite(Date.parse(b.updatedAt)) && calendarDateInTimeZone(timezone, new Date(b.updatedAt)) === date)) return null;
    limits.push(minor(applicable.dailyLimit));
  }
  return sum(limits);
}

function reportTransactions(s: ReportSources, cutoff: string) {
  const all = uniqueExpenses(s);
  const bank = (s.spend.bankTransactions ?? []).filter(t => cutoffIncludes(t.occurredAt, cutoff) && cutoffIncludes(t.recordedAt, cutoff)).sort(compareBankTransactions);
  const links = normalizeBankRefundLinks({ ...s.spend, bankTransactions: bank },
    s.spend.bankRefundLinks?.filter(link => cutoffIncludes(link.linkedAt, cutoff)));
  const debits = new Set(links.map(link => link.id));
  const credits = new Set(links.map(link => link.creditId));
  // Use the bank's date and exact amount even when the debit has no spending row.
  const refunds: { date: string; amount: number }[] = bank.filter(t => credits.has(t.id));
  let hasLegacyRefund = false;
  for (const e of all) {
    if (!e.refundedAt || !cutoffIncludes(e.refundUpdatedAt ?? e.refundedAt, cutoff) || (e.smsKey && debits.has(e.smsKey))) continue;
    if (e.refundReceivedOn && e.refundAmount !== undefined) refunds.push({ date: e.refundReceivedOn, amount: e.refundAmount });
    else hasLegacyRefund = true;
  }
  return { all, bank, refunds, hasLegacyRefund };
}

function totalsFor(s: ReportSources, { all, bank: receipts, refunds }: ReturnType<typeof reportTransactions>, range: DateRange, period: ReportPeriod): Totals {
  const rows = all.filter(e => contains(range, e.date) && cutoffIncludes(e.createdAt, period.cutoff));
  const regular = rows.filter(e => !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e) && !isRecoveryIncome(e) && !isReservedExpense(e) && !e.bet);
  // Refund marks never erase the original purchase. Returned cash has its own date.
  const categories: Record<string, number> = Object.create(null);
  for (const e of regular) categories[e.category] = sum([categories[e.category] ?? 0, minor(e.amount)]);
  const essential = rows.filter(isReservedExpense);
  const seenBills = new Set(all.map(e => e.billOccurrenceId).filter(Boolean));
  const paid = new Map(s.bills?.payments.map(p => [p.occurrenceId ?? occurrence(p.billId, p.dueDate), p]) ?? []);
  // A bill payment is already persisted in MNT; its conversion is the historical receipt.
  const standaloneBills = [...paid.entries()].filter(([id, p]) => !seenBills.has(id) && contains(range, p.paidOn));
  const billTotal = sum([amount(essential), ...standaloneBills.map(([, p]) => minor(p.amount))]);
  const bank = receipts.filter(t => contains(range, t.date));
  const linked = new Set(all.map(e => e.smsKey));
  const deposits = s.savings ? [...new Map(s.savings.depositHistory.filter(d => d.source !== "foresee" && !d.note?.startsWith("Skipped ·"))
    .map(d => [d.sourceId ?? d.id, d])).values()].filter(d => contains(range, (d.valueDate ?? d.date).slice(0, 10))) : null;
  const goalTransfers = s.savings?.goals.transactions.filter(row => contains(range, row.date)) ?? [];
  const manualLoanPayments = s.spend.loans.flatMap(loan => loan.payments ?? [])
    .filter(payment => !payment.expenseId && contains(range, payment.date));
  const spending = amount(regular);
  return {
    spending, essentialBills: billTotal,
    discretionary: amount(regular.filter(e => e.category === "shopping" || e.category === "entertainment")),
    savingsTransfers: amount(rows.filter(e => isSavingsExpense(e) && !isSelfTaxExpense(e))),
    selfTax: amount(rows.filter(isSelfTaxExpense)), loanPayments: sum([amount(rows.filter(isLoanPaymentExpense)), amount(manualLoanPayments)]),
    refunds: amount(refunds.filter(t => contains(range, t.date))),
    recoveryIncome: amount(rows.filter(isRecoveryIncome)), betting: amount(rows.filter(e => Boolean(e.bet))),
    bankInflows: amount(bank.filter(t => t.direction === "income")), bankOutflows: amount(bank.filter(t => t.direction === "expense")),
    bankOnlyOutflows: amount(bank.filter(t => t.direction === "expense" && !linked.has(t.id))),
    deposits: deposits ? sum([amount(deposits.filter(d => d.reminderKind !== "interest")), amount(goalTransfers)]) : null,
    creditedInterest: deposits ? amount(deposits.filter(d => d.reminderKind === "interest")) : null,
    budget: historicalBudget(s, range, period.timezone),
    dailyAverage: Math.round(spending / Math.max(1, countDays(range))), categories,
  };
}

function compare(range: DateRange | null, totals: Totals | null, current: Totals, covered: boolean): Comparison {
  const available = Boolean(range && totals && covered);
  const change = available ? current.spending - totals!.spending : null;
  return { range, totals, available, change,
    reason: !range ? "No matching ordinal weekday in the previous month." : !covered ? "Insufficient recorded history for these completed days." : null,
    percent: available && totals!.spending > 0 ? Math.round(change! / totals!.spending * 10000) / 100 : null,
    baseline: !available ? "unavailable" : totals!.spending > 0 ? "comparable" : current.spending > 0 ? "new_spending" : "no_change" };
}

export function calculateReport(s: ReportSources, period: ReportPeriod, generatedAt = new Date()): ReportFacts {
  const transactions = reportTransactions(s, period.cutoff);
  const { all, bank } = transactions;
  const warnings = [...s.warnings,
    "Figures describe recorded activity. Bank SMS may omit transactions below notification thresholds; bank credits are observed inflows, not verified salary or household income.",
    "Purchase debits remain in their original period; refund cash, betting, recoveries, essential bills, transfers and loan payments are separate. These totals differ deliberately from the daily budget's net-spending calculation.",
    "Date-only bill, loan and deposit records are included by financial date; their exact intraday time is unavailable. Late-arriving receipts can change a later report, never this saved snapshot.",
  ];
  if (transactions.hasLegacyRefund) warnings.push("Some older refunds have no received date/amount; no cash refund was inferred.");
  const linkedBills = new Set(all.map(e => e.billOccurrenceId));
  if (s.bills?.payments.some(p => contains(period, p.paidOn) && !linkedBills.has(p.occurrenceId ?? occurrence(p.billId, p.dueDate)))) warnings.push("Some bill receipts have no linked Spend occurrence. Standalone bill figures are separate and may overlap purchase records awaiting reconciliation; their sum is not a reconciled account cash outflow.");
  if (all.some(e => !Number.isFinite(Date.parse(e.createdAt)))) warnings.push("Some expense timestamps are unavailable; their cutoff uses financial dates.");
  if (s.savings) warnings.push("Historical accrued interest is an estimate from the saved ledger and rate history, using the saved fallback annual rate where dated rate changes are unavailable; it is not a confirmed bank credit.");
  const coverageDates = [s.spend.revenue.spendFrom, ...s.spend.archives.map(a => a.revenue.spendFrom), ...all.map(e => e.date)].filter((d): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d))).sort();
  const coverageStart = coverageDates[0] ?? null;
  const covered = (range: DateRange) => Boolean(coverageStart && coverageStart <= range.start && s.spend.settings.trackingEnabled !== false);
  const forRange = (range: DateRange) => totalsFor(s, transactions, range, period);
  const totals = forRange(period);
  const completed = forRange(period.completed);
  const comparisons = {
    previous: compare(period.previous, forRange(period.previous), completed, covered(period.previous)),
    month: compare(period.month, period.month ? forRange(period.month) : null, completed, Boolean(period.month && covered(period.month))),
  };
  if (completed.budget === null) warnings.push("Historical daily budgets are unavailable for at least one day; today's daily limit was not applied retrospectively.");
  const currentDate = calendarDateInTimeZone(period.timezone, generatedAt);
  warnings.push(bank.length ? `Bank receipt history starts ${bank[0]!.date}. Flow totals count observed receipts only; no matching receipts is not verified zero account activity.` : "No bank receipt history is available; zero observed-flow totals do not establish zero account activity.");
  const observed = (before: string) => {
    const t = bank.filter(t => t.date < before).at(-1);
    const cached = (s.spend.dailyBalances ?? []).filter(b => b.id < before && cutoffIncludes(b.recordedAt, period.cutoff) && cutoffIncludes(b.observedAt, period.cutoff))
      .sort((a, b) => a.observedAt.localeCompare(b.observedAt)).at(-1);
    const handover = s.spend.bankSwitch;
    const incoming = handover?.incoming;
    if (handover?.status === "completed" && incoming && incoming.date < before &&
        cutoffIncludes(handover.confirmedAt!, period.cutoff) &&
        (!cached || cached.observedAt <= incoming.occurredAt) && (!t || t.occurredAt <= incoming.occurredAt))
      return { amount: minor(incoming.balance), observedOn: incoming.date };
    if (cached && (!t || cached.observedAt > t.occurredAt)) return { amount: minor(cached.balance), observedOn: cached.observedOn };
    return t ? { amount: minor(t.balance), observedOn: t.date } : null;
  };
  const opening = observed(period.start), closing = observed(period.endExclusive);
  const balance = { opening, closing, change: opening && closing ? closing.amount - opening.amount : null };
  if (!opening || !closing) warnings.push("Period bank balance change unavailable: both boundary observations are required.");
  if (closing && closing.observedOn !== shiftDate(period.endExclusive, -1)) warnings.push(`Closing balance is carried from ${closing.observedOn}; it is not a fresh bank query.`);
  const historicalPrincipal = (date: string): number | null => {
    const baseline = s.savings?.accrualOpeningBalance;
    if (!baseline || baseline.effectiveDate > date) return null;
    const ledger = s.savings!.depositHistory.filter(d => d.source !== "foresee" && !d.note?.startsWith("Skipped ·") &&
      (d.valueDate ?? d.date).slice(0, 10) >= baseline.effectiveDate && (d.valueDate ?? d.date).slice(0, 10) < date);
    return sum([minor(baseline.amount), amount([...new Map(ledger.map(d => [d.sourceId ?? d.id, d])).values()])]);
  };
  let estimatedGrossInterest: number | null = null;
  if (s.savings && period.endExclusive > period.start) {
    const daily = new Map<string, number>();
    for (const month of new Set([period.start.slice(0, 7), shiftDate(period.endExclusive, -1).slice(0, 7)])) {
      // A later accumulated baseline must not hide the requested earlier days.
      const accrual = calculateMonthlyAccrual({ ...s.savings, interestBaselines: [] }, month, period.endExclusive);
      for (const d of accrual.daily) if (contains(period, d.date)) daily.set(d.date, minor(d.grossInterest));
    }
    if (daily.size === countDays(period) && period.kind === "scheduled") estimatedGrossInterest = sum([...daily.values()]);
  }
  const bills = s.bills ? projectedOccurrences(s.bills, currentDate, shiftDate(currentDate, 6)).map(b => ({
    due: b.nextDue, name: b.name.slice(0, 100),
    ...(b.frequency === "hourly" ? { estimated: true } : {}),
    amount: Number.isFinite(billAmount(b)) ? minor(billAmount(b)) : null,
    original: `${billOriginalAmount(b)} ${b.currency ?? "MNT"}`, rate: b.conversion ? `${b.conversion.exchangeRate} on ${b.conversion.exchangeRateDate} (estimate)` : null,
  })) : null;
  const currentBank = observed(shiftDate(currentDate, 1));
  const reserve = sum(bills?.flatMap(b => b.amount === null ? [] : [b.amount]) ?? []);
  const loans = sortByDueDate(activeLoans(s.spend.loans)).map(loan => ({ due: loan.dueDate, amount: minor(loanRemaining(loan)) }));
  const dueLoans = sum(loans.filter(loan => loan.due <= shiftDate(currentDate, 6)).map(loan => loan.amount));
  const current = {
    asOf: generatedAt.toISOString(), bankBalance: currentBank,
    runwayDays: currentBank && completed.dailyAverage > 0 && bills && !bills.some(b => b.amount === null)
      ? Math.max(0, Math.floor((currentBank.amount - reserve - dueLoans) / completed.dailyAverage)) : null,
    bills,
    loans,
  };
  warnings.push("Runway estimates assume the recorded seven-day purchase rate continues, after listed bills and loans due within the same window. Savings deposits and Spend transfers can describe the same debit and are never added together.");
  for (const source of s.sources) if (source.updatedAt && generatedAt.getTime() - Date.parse(source.updatedAt) > 7 * 86400000) warnings.push(`${source.pathname} has not changed in over seven days; verify source freshness.`);
  const signals: string[] = [];
  const enough = covered(period.completed) && comparisons.previous.available;
  const overspent = completed.budget !== null && completed.spending > completed.budget;
  if (!enough) signals.push("Recorded history does not cover both completed comparison windows.");
  if (overspent) signals.push("Recorded purchase spending exceeded the recoverable historical daily budgets.");
  if (comparisons.previous.available && completed.discretionary > comparisons.previous.totals!.discretionary) signals.push("Discretionary purchases increased over the preceding completed days.");
  if (bills?.some(b => b.due < currentDate)) signals.push("There are overdue bill obligations; postponing payment is not an improvement.");
  if (loans.some(loan => loan.due < currentDate)) signals.push("Some recorded loans have an overdue balance.");
  if (bills?.some(b => b.amount === null)) signals.push("Some upcoming obligations lack a currency conversion.");
  signals.push("Unclassified bank inflows and incomplete account coverage prevent a general financial-health improvement verdict.");
  const assessment = !enough ? "insufficient_data" : overspent || (comparisons.previous.available && completed.discretionary > comparisons.previous.totals!.discretionary) ? "worse" : "mixed";
  const largest = all.filter(e => contains(period, e.date) && cutoffIncludes(e.createdAt, period.cutoff) && !isRecoveryIncome(e))
    .sort((a, b) => b.amount - a.amount).slice(0, 5).map(e => ({ category: e.category, amount: minor(e.amount), date: e.date }));
  const previousCategoryIds = comparisons.previous.available ? Object.keys(comparisons.previous.totals!.categories) : [];
  const comparisonCategoryIds = new Set([...Object.keys(completed.categories), ...previousCategoryIds]);
  const categoryIds = new Set([...Object.keys(totals.categories), ...comparisonCategoryIds, ...largest.map(row => row.category)]);
  const categoryLabels = Object.fromEntries(getCategories(s.spend.settings).filter(c => categoryIds.has(c.id)).map(c => [c.id, c.label]));
  const facts: ReportFacts = {
    version: 1, generatedAt: generatedAt.toISOString(), currency: s.spend.settings.currency || "MNT", period, sources: s.sources,
    warnings, coverageStart, totals, completed,
    today: period.kind === "manual" ? forRange({ start: period.completed.endExclusive, endExclusive: period.endExclusive }) : null,
    comparisons, largest, categoryLabels,
    balance, savings: { opening: historicalPrincipal(period.start), closing: historicalPrincipal(period.endExclusive), estimatedGrossInterest },
    current, assessment, signals, evidence: [],
  };
  const metrics = (prefix: string, label: string, values: Totals) => Object.entries(values).filter(([, v]) => typeof v === "number" || v === null).map(([key, value]) => ({ id: `${prefix}.${key}`, label: `${label}: ${key}`, value: value === null ? "unavailable" : money(value as number, facts.currency) }));
  const comparisonEvidence = (c: Comparison) => !c.available ? c.reason! : `${c.range!.start} through ${shiftDate(c.range!.endExclusive, -1)}: ${money(c.totals!.spending, facts.currency)} in purchases; change ${money(c.change!, facts.currency)}${c.percent === null ? ` (${c.baseline === "new_spending" ? "new spending" : "no change"})` : ` (${c.percent}%)`}.`;
  const comparisonMetrics = (id: string, c: Comparison) => [
    { id: `${id}.spending`, label: `${id}: бүртгэгдсэн харьцуулах худалдан авалт`, value: c.available ? money(c.totals!.spending, facts.currency) : "unavailable" },
    { id: `${id}.change`, label: `${id}: бүтсэн өдрийн худалдан авалтын гарын үсэг зурсан өөрчлөлт`, value: c.available ? money(c.change!, facts.currency) : "unavailable" },
    { id: `${id}.absoluteChange`, label: `${id}: бүтсэн өдрийн худалдан авалтын өөрчлөлтийн хэмжээ`, value: c.available ? money(Math.abs(c.change!), facts.currency) : "unavailable" },
    { id: `${id}.percent`, label: `${id}: гарын үсэг зурсан хувь хэмжээний өөрчлөлт`, value: c.percent === null ? "unavailable" : `${c.percent}%` },
    { id: `${id}.absolutePercent`, label: `${id}: хувиарсан өөрчлөлтийн хэмжээ`, value: c.percent === null ? "unavailable" : `${Math.abs(c.percent)}%` },
  ];
  facts.evidence = [
    ...metrics("completed", "Seven completed days", completed),
    ...metrics("range", "Whole requested range", totals),
    ...Object.entries(totals.categories).map(([key, value]) => ({ id: `category.${key}`, label: `Хүрээний ангилал: ${reportCategoryLabel(facts, key)}`, value: money(value, facts.currency) })),
    ...(comparisons.previous.available ? [...comparisonCategoryIds].map(key => ({
      id: `categoryChange.${key}`, label: `Төгссөн өдрүүдийн ангилал ${reportCategoryLabel(facts, key)}, өмнөх дууссан өдрүүдийн эсрэг`,
      value: `${money(completed.categories[key] ?? 0, facts.currency)} versus ${money(comparisons.previous.totals!.categories[key] ?? 0, facts.currency)}; change ${money((completed.categories[key] ?? 0) - (comparisons.previous.totals!.categories[key] ?? 0), facts.currency)}`,
      insertable: false,
    })) : []),
    ...comparisonMetrics("previous", comparisons.previous), ...comparisonMetrics("month", comparisons.month),
    { id: "comparison.previous", label: "Өмнөх бүтэн өдрүүд", value: comparisonEvidence(comparisons.previous), insertable: false },
    { id: "comparison.month", label: "Өмнөх сарын дууссан өдрүүд", value: comparisonEvidence(comparisons.month), insertable: false },
    { id: "current.obligations", label: "Төлбөрийн үүрэг (үйлдвэрлэлтийн байдлаар)", value: bills === null ? "unavailable" : `${bills.length} listed unpaid obligations; known amounts total ${money(reserve, facts.currency)}. ${bills.some(b => b.amount === null) ? "Unconverted foreign bills excluded." : ""}`, insertable: false },
    { id: "current.loanOutstanding", label: "Бүртгэсэн зээлийн төлөх үлдэгдэл", value: money(sum(loans.map(loan => loan.amount)), facts.currency) },
    { id: "current.loanDueSoon", label: "Хугацаа хэтэрсэн болон ойрын долоо хоногт төлөх зээлийн үлдэгдэл", value: money(dueLoans, facts.currency) },
    { id: "current.runway", label: "Бүртгэсэн төлбөр, зээлийг нөөцөлсний дараах зарцуулж хүрэлцэх хоног", value: current.runwayDays === null ? "unavailable" : `${current.runwayDays} days` },
    { id: "savings.estimatedInterest", label: "Цаг хугацааны тооцоолсон нийт ногдох хүү", value: estimatedGrossInterest === null ? "unavailable" : money(estimatedGrossInterest, facts.currency) },
    { id: "quality", label: "Хязгаарлалт", value: warnings.join(" "), insertable: false },
    { id: "assessment", label: "Үнэлгээ", value: `${assessment}: ${signals.join(" ")}`, insertable: false },
    ...(facts.today ? metrics("today", "Today through cutoff (partial)", facts.today) : []),
  ];
  return facts;
}
