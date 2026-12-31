import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateReport, minor } from "./calculate";
import { expense, fixtureOverview, fixtureSources } from "./fixtures.test-helpers";
import { validateOverview } from "./ai";
import { reportPeriod } from "./periods";
import { renderReport } from "./render";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { normalizeSubscriptionsData } from "@/modules/subscriptions/lib/types";
import { billExpenseFields } from "@/modules/spend/lib/link-expense-bill";

const now = new Date("2026-11-09T01:00:00Z");
const weekly = reportPeriod("scheduled", now, "Asia/Ulaanbaatar");

test("both email formats use the saved category name and accept its overview metric", () => {
  const source = fixtureSources();
  const category = "category-00000000-0000-4000-8000-000000000001";
  const label = "Хадгаламж руу";
  source.spend.settings.categories = [{ id: category, label, emoji: "🏦", color: "#22c55e" }];
  source.spend.expenses = [expense("custom-category", "2026-11-04", 125.50, { category })];
  const facts = calculateReport(source, weekly, now);
  const metric = `category.${category}`;
  assert.equal(facts.totals.categories[category], 12550);
  assert.equal(facts.evidence.find(row => row.id === metric)?.label, `Хүрээний ангилал: ${label}`);
  assert.ok(facts.evidence.find(row => row.id === `categoryChange.${category}`)?.label.includes(label));

  const overview = fixtureOverview(facts);
  overview.overview = [{ text: `This category recorded {{${metric}}}.`, evidenceIds: [metric] }];
  const rendered = renderReport(facts, validateOverview(overview, facts));
  for (const body of [rendered.html, rendered.text]) {
    assert.equal(body.split(label).length - 1, 2); // Spending breakdown and largest payments
    assert.ok(body.includes("This category recorded 125.50 MNT."));
    assert.ok(!body.includes(category));
  }
});

test("retired self-tax does not reduce runway or appear as a current obligation", () => {
  const sources = fixtureSources();
  sources.spend.expenses = [expense("purchase", "2026-11-03", 100)];
  sources.spend.bankTransactions = [{ id: "bank", direction: "income", amount: 1000,
    balance: 1000, date: "2026-11-08", occurredAt: "2026-11-08T01:00:00Z",
    recordedAt: "2026-11-08T01:00:00Z", note: "Income" }];
  const baseline = calculateReport(sources, weekly, now);
  assert.notEqual(baseline.current.runwayDays, null);
  sources.spend.selfTax = { accrued: 900, rate: 15 };
  sources.spend.revenue.selfTaxDue = 900;
  const retired = calculateReport(sources, weekly, now);
  assert.equal(retired.current.runwayDays, baseline.current.runwayDays);
  assert.equal("selfTaxDue" in retired.current, false);
  assert.equal(retired.evidence.some(row => row.id === "current.selfTax"), false);
  const rendered = renderReport(retired, null);
  assert.doesNotMatch(rendered.html, /self-tax/i);
  assert.doesNotMatch(rendered.text, /self-tax/i);
});

test("upcoming report obligations apply sales only inside their due-date window", () => {
  const s = fixtureSources();
  const bill = { id: "sale", name: "Internet", amount: 50000, currency: "MNT", category: "Utilities" as const,
    frequency: "monthly" as const, anchorDay: 9, nextDue: "2026-11-09", paused: false, autopay: false, notes: "",
    discount: { percent: 30, startsOn: "2026-11-09", endsOn: "2026-12-09" } };
  s.bills!.bills = [bill, { ...bill, id: "expired", discount: { ...bill.discount, endsOn: "2026-11-09", startsOn: "2026-10-09" } }];
  assert.deepEqual(calculateReport(s, weekly, now).current.bills?.map(b => b.amount), [5000000, 3500000]);
});
test("money retains hundredths, archive/live/SMS/bill identities deduplicate, cash never adds to purchases", () => {
  const s = fixtureSources();
  s.spend.expenses = [expense("same", "2026-11-03", 1.11, { smsKey: "sms-1" }), expense("bill", "2026-11-04", 2.22, { kind: "reserved", billOccurrenceId: '["b","2026-11-04"]' })];
  s.spend.archives = [{ id: "a", archivedAt: now.toISOString(), expenses: [expense("same", "2026-11-03", 999), expense("duplicate", "2026-11-03", 1.11, { smsKey: "sms-1" })], revenue: s.spend.revenue, budget: s.spend.budget, loans: [], selfTax: s.spend.selfTax }];
  s.spend.bankTransactions = [{ id: "sms-1", direction: "expense", amount: 1.11, balance: 100, date: "2026-11-03", occurredAt: "2026-11-03T01:00:00Z", recordedAt: "2026-11-03T01:00:00Z", note: "private sms" }];
  s.bills!.payments = [{ id: "p", billId: "b", name: "Bill", amount: 2.22, dueDate: "2026-11-04", paidOn: "2026-11-04", nextDue: "2026-12-04" }];
  const f = calculateReport(s, weekly, now);
  assert.equal(f.totals.spending, 111); assert.equal(f.totals.essentialBills, 222);
  assert.equal(f.totals.bankOutflows, 111); assert.equal(f.totals.bankOnlyOutflows, 0);
  assert.equal(minor(0.1) + minor(0.2), 30);
});
test("a paid hourly refill is counted once and no longer forecast against the old balance", () => {
  const s = fixtureSources();
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", amount: 5000,
    frequency: "hourly", essential: true,
    hourlyCredit: { observedAt: "2026-11-07T00:00:00.000Z", balance: "60", threshold: "1", rate: "1" } }] });
  const [bill] = data.bills;
  const debit = expense("debit", "2026-11-08", 5123.45, billExpenseFields(bill, "debit"));
  s.spend.expenses = [debit];
  s.bills = normalizeSubscriptionsData(recordPayment(data, bill.id, debit.amount, debit.date, bill.nextDue,
    undefined, undefined, { id: debit.id, occurredAt: debit.createdAt }));
  const report = calculateReport(s, weekly, now);
  assert.equal(report.totals.essentialBills, 512345);
  assert.equal(report.totals.spending, 0);
  assert.deepEqual(report.current.bills, []);
  assert.ok(!report.warnings.some(message => message.includes("Standalone bill")));
});
test("refund cash and transfers retain separate dates and meanings", () => {
  const s = fixtureSources();
  s.spend.expenses = [expense("old", "2026-10-20", 100, { refundedAt: "2026-11-05T01:00:00Z", refundAmount: 80.51, refundReceivedOn: "2026-11-05" }),
    expense("purchase", "2026-11-03", 40, { refundedAt: "2026-11-04T01:00:00Z" }),
    expense("save", "2026-11-04", 10, { kind: "savings", category: "savings" }), expense("tax", "2026-11-04", 5, { kind: "self_tax" }),
    expense("loan", "2026-11-04", 20, { kind: "loan" }), expense("bet", "2026-11-04", 30, { bet: { odds: 2, status: "won", updatedAt: "2026-11-04T02:00:00Z" } })];
  const f = calculateReport(s, weekly, now);
  assert.equal(f.totals.spending, 4000); assert.equal(f.totals.refunds, 8051);
  assert.equal(f.totals.savingsTransfers, 1000); assert.equal(f.totals.selfTax, 500);
  assert.equal(f.totals.loanPayments, 2000); assert.equal(f.totals.betting, 3000);
  assert.ok(f.warnings.some(w => w.includes("older refunds")));
});
test("linked refunds use the credit's date and cents without changing purchases or gross bank flows", () => {
  const s = fixtureSources();
  const linkedAt = "2026-11-08T05:00:00Z";
  const receipt = (id: string, direction: "expense" | "income", date: string, amount: number) => ({
    id, direction, date, amount, balance: 1000, note: "", occurredAt: `${date}T01:00:00Z`, recordedAt: `${date}T01:00:00Z`,
  });
  s.spend.bankTransactions = [
    receipt("purchase", "expense", "2026-10-31", 125.41),
    receipt("refund", "income", "2026-11-03", 125.41),
    receipt("hold", "expense", "2026-11-04", 45.72),
    receipt("reversal", "income", "2026-11-04", 45.72),
    receipt("other", "income", "2026-11-05", 100),
  ];
  s.spend.expenses = [
    expense("old", "2026-10-31", 125, { smsKey: "purchase", refundedAt: linkedAt }),
    expense("manual", "2026-11-05", 9, { refundedAt: linkedAt, refundReceivedOn: "2026-11-08", refundAmount: 8.55 }),
  ];
  s.spend.bankRefundLinks = [
    { id: "purchase", creditId: "refund", linkedAt },
    { id: "hold", creditId: "reversal", linkedAt },
  ];
  const f = calculateReport(s, weekly, now);
  assert.equal(f.totals.refunds, 17968);
  assert.equal(f.totals.bankInflows, 27113);
  assert.equal(f.totals.bankOutflows, 4572);
  assert.equal(f.totals.bankOnlyOutflows, 4572);
  assert.equal(f.totals.spending, 900);
  assert.equal(f.comparisons.previous.totals?.spending, 12500);
  assert.equal(f.comparisons.previous.totals?.refunds, 0);
  assert.ok(!f.warnings.some(w => w.includes("older refunds")));
  const report = renderReport(f, null);
  assert.ok(report.text.includes("Буцаан авсан мөнгө | 179.68 MNT"));
  assert.ok(report.html.includes("₮179.68"));
});
test("a report only recognizes links and bank receipts available at the cutoff", () => {
  const s = fixtureSources(), cutoff = new Date("2026-11-07T07:00:00Z");
  const before = "2026-11-07T06:00:00Z", after = "2026-11-07T08:00:00Z";
  const period = reportPeriod("manual", cutoff, "Asia/Ulaanbaatar");
  const receipt = { date: "2026-11-07", amount: 30.25, balance: 300, note: "", occurredAt: before, recordedAt: before };
  s.spend.bankTransactions = [
    { ...receipt, id: "debit", direction: "expense" },
    { ...receipt, id: "credit", direction: "income" },
  ];
  const link = { id: "debit", creditId: "credit", linkedAt: before };
  s.spend.bankRefundLinks = [{ ...link, linkedAt: after }];
  assert.equal(calculateReport(s, period, cutoff).totals.refunds, 0);
  s.spend.bankRefundLinks = [link, link];
  const current = calculateReport(s, period, cutoff);
  assert.equal(current.today?.refunds, 3025);
  assert.equal(current.completed.refunds, 0);
  s.spend.bankTransactions[1]!.recordedAt = after;
  assert.equal(calculateReport(s, period, cutoff).totals.refunds, 0);
});
test("reports count linked and manual repayments once and use outstanding loan principal", () => {
  const s = fixtureSources();
  s.spend.expenses = [expense("payment", "2026-11-04", 20.25, { kind: "loan" }),
    expense("deposit", "2026-11-04", 10, { kind: "savings" })];
  s.spend.loans = [{ id: "loan", amount: 100, dueDate: "2026-11-08", note: "Fixture",
    createdAt: "2026-11-03T00:00:00Z", payments: [
      { id: "linked", date: "2026-11-04", amount: 20.25, expenseId: "payment" },
      { id: "manual", date: "2026-11-04", amount: 15.5 },
    ] }];
  s.savings!.goals.transactions = [
    { id: "deposit", accountId: "emergency-fund", amount: 10, date: "2026-11-04", note: "", sourceExpenseId: "deposit" },
  ];
  const f = calculateReport(s, weekly, now);
  assert.equal(f.totals.loanPayments, 3575);
  assert.deepEqual(f.current.loans, [{ due: "2026-11-08", amount: 6425 }]);
  assert.equal(f.totals.deposits, 1000);
  assert.equal(f.totals.savingsTransfers, 1000);
});

test("manual overview includes today through the captured cutoff but comparisons use completed days", () => {
  const s = fixtureSources(), cutoff = new Date("2026-11-07T07:00:00Z");
  s.spend.expenses = [expense("old", "2026-10-31", 10), expense("today", "2026-11-07", 100), expense("future", "2026-11-07", 999, { createdAt: "2026-11-07T08:00:00Z" })];
  const f = calculateReport(s, reportPeriod("manual", cutoff, "Asia/Ulaanbaatar"), cutoff);
  assert.equal(f.totals.spending, 11000); assert.equal(f.completed.spending, 1000); assert.equal(f.today!.spending, 10000);
  assert.equal(f.comparisons.previous.change, 1000); assert.equal(f.comparisons.previous.percent, null);
  assert.equal(f.comparisons.previous.baseline, "new_spending");
});
test("missing history, missing optional documents, changed budgets and stale balances are explicit", () => {
  const s = fixtureSources();
  s.spend.revenue.spendFrom = "2026-11-05"; s.spend.budget.updatedAt = "2026-11-08T00:00:00Z";
  s.savings = null; s.bills = null;
  const f = calculateReport(s, weekly, now);
  assert.equal(f.assessment, "insufficient_data"); assert.equal(f.comparisons.previous.available, false);
  assert.equal(f.totals.deposits, null); assert.equal(f.totals.budget, null);
  assert.equal(f.balance.change, null); assert.equal(f.current.runwayDays, null);
});
test("savings source IDs deduplicate deposits and current principal is never projected into old periods", () => {
  const s = fixtureSources();
  s.savings!.balance = 999999; s.savings!.accrualOpeningBalance = undefined;
  s.savings!.depositHistory = [{ id: "a", sourceId: "source-1", amount: 12.34, date: "2026-11-04" }, { id: "b", sourceId: "source-1", amount: 12.34, date: "2026-11-04" }, { id: "c", amount: 5.67, date: "2026-11-04", reminderKind: "interest" }];
  const f = calculateReport(s, weekly, now);
  assert.equal(f.totals.deposits, 1234); assert.equal(f.totals.creditedInterest, 567); assert.equal(f.savings.opening, null);
});
test("recorded bill payment uses actual MNT paid, not its earlier FX estimate", () => {
  const s = fixtureSources();
  s.bills!.payments = [{ id: "foreign-paid", billId: "usd-bill", name: "Төлбөр", amount: 73000, dueDate: "2026-11-04", paidOn: "2026-11-04", nextDue: "2026-12-04",
    conversion: { originalAmount: 20, originalCurrency: "USD", convertedAmount: 72000, convertedCurrency: "MNT", exchangeRate: "3600", exchangeRateDate: "2026-11-03", exchangeRateProvider: "golomt", exchangeRateType: "non_cash_sell" } }];
  assert.equal(calculateReport(s, weekly, now).totals.essentialBills, 7300000);
});

test("a bank switch updates the report balance without adding a flow or exposing the switch as salary", () => {
  const sources = fixtureSources();
  const baseline = calculateReport(sources, weekly, now);
  const occurredAt = "2026-11-08T04:02:00Z";
  const receipt = { id: "sms:1", date: "2026-11-08", occurredAt, recordedAt: occurredAt, amount: 3000000, balance: 3000010.50 };
  sources.spend.bankSwitch = {
    id: "fixture", cycleId: "cycle", sender: "132525", status: "completed",
    startedAt: "2026-11-08T04:01:00Z", expiresAt: "2026-11-09T04:01:00Z",
    confirmedAt: "2026-11-08T04:03:00Z", tdb: 3000100, fee: 100, opening: 10.50, transfer: 3000000,
    outgoing: { ...receipt, id: "sms:2", balance: 0 }, incoming: receipt, available: receipt.balance,
    difference: 0, budgetOffset: -89.50, backups: {},
  };
  const result = calculateReport(sources, weekly, now);
  assert.equal(result.balance.closing?.amount, 300001050);
  assert.deepEqual(result.totals, baseline.totals);
});
