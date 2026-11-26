import { money, reportCategoryLabel } from "./calculate";
import { resolveClaim } from "./ai";
import { shiftDate, type DateRange } from "./periods";
import type { AiOverview, OverviewClaim, RenderedReport, ReportFacts, Totals } from "./types";
import { renderDesignedEmail } from "./email-design";

export { escapeHtml } from "./email-design";
const rangeLabel = (r: DateRange) => `${r.start} – ${shiftDate(r.endExclusive, -1)}`;
const assessmentLabel = (s: string) => s === "insufficient_data" ? "Insufficient data" : s[0]!.toUpperCase() + s.slice(1);
const labels: Partial<Record<keyof Totals, string>> = {
  spending: "Purchase spending", essentialBills: "Essential bills / standalone bill receipts", discretionary: "Discretionary purchases (shopping + entertainment)",
  savingsTransfers: "Spend savings transfers", selfTax: "Legacy self-tax transfers", loanPayments: "Loan payments", refunds: "Refund cash received",
  recoveryIncome: "Marked recovery inflows", betting: "Bet stakes (all outcomes)", bankInflows: "Observed bank inflows", bankOutflows: "Observed bank outflows",
  bankOnlyOutflows: "Uncategorized bank outflows (not added to spending)", deposits: "Planner recorded net deposits", creditedInterest: "Planner confirmed interest credits",
  budget: "Recoverable historical purchase budget", dailyAverage: "Purchase daily average",
};

export function renderReport(facts: ReportFacts, ai: AiOverview | null, options: { delayed?: boolean; revision?: number } = {}): RenderedReport {
  const p = facts.period, fmt = (n: number | null) => n === null ? "Unavailable" : money(n, facts.currency);
  const cutoff = new Intl.DateTimeFormat("en-GB", { timeZone: p.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(p.cutoff));
  const subject = `${options.revision && options.revision > 1 ? "Corrected · " : ""}${options.delayed ? "Delayed · " : ""}Life ${p.kind === "manual" ? "finance overview" : "weekly finances"} · ${rangeLabel(p)} · ${p.kind === "manual" ? `Through ${cutoff}` : assessmentLabel(facts.assessment)}`;
  const sections: { title: string; paragraphs?: string[]; rows?: string[][]; headers?: string[] }[] = [];
  const claims = (values: OverviewClaim[]) => values.map(c => resolveClaim(c, facts));
  sections.push({ title: "AI overview", paragraphs: ai ? claims(ai.overview) : ["AI overview unavailable. This factual report contains the saved calculations; it will not be sent again automatically when AI recovers."] });
  if (ai?.wins.length) sections.push({ title: "What went well", paragraphs: claims(ai.wins) });
  if (ai?.concerns.length) sections.push({ title: "Needs attention", paragraphs: claims(ai.concerns) });
  sections.push({ title: "Completed-day comparisons", headers: ["Period", "Dates", "Purchases", "Change"], rows: [
    ["Report completed days", rangeLabel(p.completed), fmt(facts.completed.spending), "—"],
    ...(["previous", "month"] as const).map(key => {
      const c = facts.comparisons[key];
      return [key === "previous" ? "Previous completed days" : "Previous month (matching ordinal weekday)", c.range ? rangeLabel(c.range) : "Unavailable",
        c.available ? fmt(c.totals!.spending) : "Insufficient data",
        c.available ? `${fmt(c.change)}${c.percent !== null ? ` (${c.percent > 0 ? "+" : ""}${c.percent}%)` : c.baseline === "new_spending" ? " · new spending" : " · no change"}` : c.reason!];
    }),
  ] });
  sections.push({ title: "Finance details for the whole requested range", headers: ["Metric", "Recorded amount"], rows: Object.entries(labels).filter(([key]) => key !== "selfTax" || facts.totals.selfTax > 0).map(([key, label]) => [label!, fmt(facts.totals[key as keyof Totals] as number | null)]) });
  if (facts.today) sections.push({ title: `Request day (${p.completed.endExclusive}) — partial through the captured cutoff`, headers: ["Metric", "Amount so far"], rows: [
    ["Purchase spending", fmt(facts.today.spending)], ["Essential bills", fmt(facts.today.essentialBills)], ["Observed inflows", fmt(facts.today.bankInflows)], ["Observed outflows", fmt(facts.today.bankOutflows)],
  ], paragraphs: ["Activity on the captured request date is included above and excluded from completed-day change percentages and the assessment."] });
  sections.push({ title: "Spending categories", headers: ["Category", "Purchase amount"], rows: Object.entries(facts.totals.categories).sort((a, b) => b[1] - a[1]).map(([c, v]) => [reportCategoryLabel(facts, c), fmt(v)]) });
  sections.push({ title: "Largest recorded payments", headers: ["Date", "Category / kind", "Amount"], rows: facts.largest.map(e => [e.date, reportCategoryLabel(facts, e.category), fmt(e.amount)]) });
  const boundary = (b: ReportFacts["balance"]["opening"]) => b ? `${fmt(b.amount)} · observed ${b.observedOn}` : "Unavailable";
  sections.push({ title: "Cash and savings", rows: [
    ["Opening bank observation", boundary(facts.balance.opening)], ["Closing bank observation", boundary(facts.balance.closing)], ["Observed balance change", fmt(facts.balance.change)],
    ["Reconstructed opening savings principal", fmt(facts.savings.opening)], ["Reconstructed closing savings principal", fmt(facts.savings.closing)], ["Estimated gross accrued interest", fmt(facts.savings.estimatedGrossInterest)],
  ], paragraphs: ["Bank flows describe the observed account and overlap with categorized payments. Do not add them to spending or treat them as consolidated income. Savings deposits and Spend transfers may describe the same transfer; they are not added together."] });
  sections.push({ title: `Current obligations and runway · as of ${facts.current.asOf}`, rows: [
    ["Latest observed bank balance", boundary(facts.current.bankBalance)], ["Runway estimate after listed bills", facts.current.runwayDays === null ? "Unavailable" : `${facts.current.runwayDays} days`],
  ], paragraphs: ["Runway uses the seven completed days' purchase average; unrecorded obligations, stale balances and future income are excluded."] });
  sections.push({ title: "Upcoming seven-day bills and overdue obligations", headers: ["Due", "Bill", "Amount / estimate"], rows: facts.current.bills?.map(b => [b.due, b.name, `${fmt(b.amount)}${b.rate ? ` · ${b.original} · rate ${b.rate}` : b.amount === null ? ` · ${b.original} (conversion unavailable)` : ""}`]) ?? [], paragraphs: facts.current.bills === null ? ["Bill source unavailable."] : facts.current.bills.length ? [] : ["No unpaid obligations recorded in this range."] });
  sections.push({ title: "Pending loan reminders", headers: ["Due", "Amount"], rows: facts.current.loans.map(l => [l.due, fmt(l.amount)]), paragraphs: ["These reminders do not establish total outstanding debt."] });
  sections.push({ title: "Assessment", paragraphs: [assessmentLabel(facts.assessment), ...facts.signals] });
  sections.push({ title: "Three actions for next week", paragraphs: ai ? claims(ai.actions) : [
    "Check that bank SMS forwarding and recorded purchase history are current before judging changes.",
    "Review the listed overdue and upcoming obligations against the latest observed bank balance.",
    "Reconcile savings transfers with confirmed planner deposits and keep refunds dated when cash is received.",
  ] });
  sections.push({ title: "Data quality", paragraphs: [
    `Requested range: ${rangeLabel(p)}. Cutoff: ${cutoff} (${p.timezone}). Generated: ${facts.generatedAt}.`,
    `Comparison policy: matching ordinal starting weekday in the previous calendar month. Recorded history starts ${facts.coverageStart ?? "at an unknown date"}.`,
    ...facts.sources.map(s => `${s.pathname}: ${s.status}; last saved ${s.updatedAt ?? "unavailable"}; source fingerprint ${s.version.slice(0, 12)}.`),
    ...Object.values(facts.comparisons).flatMap(c => c.reason ? [c.reason] : []), ...facts.warnings,
  ] });
  const heading = `${p.kind === "manual" ? "Finance overview" : "Weekly finances"} · ${rangeLabel(p)}`;
  const intro = `Cutoff: ${cutoff} (${p.timezone}). ${p.kind === "manual" ? "Includes today's partial activity." : "Completed Monday–Sunday week."}${options.delayed ? " Delivery was delayed." : ""}`;
  const html = renderDesignedEmail(facts, ai, options.delayed);
  const text = [heading, intro, ...sections.flatMap(s => ["", s.title, ...(s.paragraphs ?? []), ...(s.headers ? [s.headers.join(" | ")] : []), ...(s.rows?.map(r => r.join(" | ")) ?? [])])].join("\n");
  return { subject, html, text };
}
