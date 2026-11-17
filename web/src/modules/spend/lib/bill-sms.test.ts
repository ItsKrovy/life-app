import assert from "node:assert/strict";
import { test } from "node:test";
import { occurrenceId, recordPayment } from "@/modules/subscriptions/lib/calc";
import { matchBillCharge } from "@/modules/subscriptions/lib/reserve";
import { createDefaultSubscriptionsData, type Bill } from "@/modules/subscriptions/lib/types";
import { createDefaultAppData, type AppData } from "../types";
import { buildSpendView } from "./mobile-snapshot";
import { applyEssentialCharge, releaseEssentialCharge } from "./reserved-expense";
import { survivalSnapshot } from "./revenue";
import { applySms } from "./sms";

const now = new Date("2026-11-04T12:00:00Z");
const date = "2026-11-04";
const bill: Bill = { id: "loan", name: "Loan", amount: 100_000, remarks: "MONPAPOS",
  category: "Other", frequency: "monthly", nextDue: date, anchorDay: 4,
  paused: false, autopay: false, essential: true, notes: "" };
const doc = (...bills: Bill[]) => ({ ...createDefaultSubscriptionsData(), bills });
const sms = (remarks = "MONPAPOS", amount = 100_000) =>
  `110*****02 has been debited with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${remarks} Balance: ${(1_000_000 - amount).toFixed(2)},`;
const cycle = (): AppData => ({ ...createDefaultAppData(), revenue: {
  payday: 22, setupMode: "balance", spendFrom: "2026-11-01", endDate: "2026-11-30", saveThisMonth: false, savePercent: 0,
  entries: [{ id: "cycle", amount: 1_000_000, receivedOn: "2026-11-01", createdAt: "2026-11-01T00:00:00Z" }],
} });

test("MONPAPOS configured on an essential bill draws its reserve and settles exactly once", () => {
  const bills = doc(bill);
  const match = matchBillCharge(bills, "MONPAPOS", 100_000, date);
  const result = applySms(cycle(), sms(), now, match);
  assert.equal(result.expense?.kind, "reserved");
  assert.equal(result.expense?.billOccurrenceId, occurrenceId(bill.id, date));
  assert.equal(result.billPayment?.billId, bill.id);
  assert.equal(result.data.expenses.length, 1);
  assert.equal(result.data.selfTax.accrued, 0);
  assert.equal(survivalSnapshot(result.data.revenue, result.data.expenses, now).remaining, 900_000);
  const payment = result.billPayment!;
  const paid = recordPayment(bills, payment.billId, payment.amount, payment.paidOn, payment.dueDate);
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.bills[0].nextDue, "2026-12-04");
  const view = buildSpendView(result.data, now, paid);
  assert.equal(view.survival.spentThisCycle, 0);
  assert.equal(view.survival.remaining, 900_000);
  assert.equal(view.leftover?.spent, 0);
  assert.equal(view.pace.average, 0);
  assert.equal(view.dailyAverage30, 0);
  const retry = applySms(result.data, sms(), now, matchBillCharge(paid, "MONPAPOS", 100_000, date));
  assert.equal(retry.duplicate, true);
  assert.equal(retry.billPayment, undefined);
  assert.equal(retry.data.expenses.length, 1);
});

test("non-essential MONPAPOS still settles its bill and retains loan accounting through undo", () => {
  const result = applySms(cycle(), sms(), now, matchBillCharge(doc({ ...bill, essential: false }), "MONPAPOS", 100_000, date));
  assert.equal(result.expense?.kind, "loan");
  assert.equal(result.billPayment?.billId, bill.id);
  assert.equal(result.expense?.billId, bill.id);
  assert.equal(result.data.selfTax.accrued, 0);
  assert.equal(releaseEssentialCharge(result.data, result.expense!.billOccurrenceId!).expenses[0].kind, "loan");
  const unmatched = applySms(cycle(), sms(), now);
  assert.equal(unmatched.expense?.kind, "loan");
  assert.equal(unmatched.billPayment, undefined);
});

test("ordinary non-essential bill SMS remains spending, links the expense and preserves payment cents", () => {
  const match = matchBillCharge(doc({ ...bill, essential: false, remarks: "PROVIDER" }), "POS PROVIDER", 99_999.75, date);
  const result = applySms(cycle(), sms("POS PROVIDER", 99_999.75), now, match);
  assert.equal(result.expense?.kind, "spend");
  assert.equal(result.expense?.category, "bills");
  assert.equal(result.expense?.billId, bill.id);
  assert.equal(result.data.selfTax.accrued, 0);
  assert.equal(result.billPayment?.amount, 99_999.75);
  assert.equal(result.transaction?.amount, 99_999.75);
  const view = buildSpendView(result.data, now);
  assert.equal(view.survival.spentThisCycle, 100_000);
  assert.equal(view.leftover?.spent, 100_000);
  assert.equal(view.pace.average, 100_000);
  assert.equal(view.dailyAverage30, 100_000 / 30);
});

test("bill settlement works while tracking is off or the cycle has ended", () => {
  const data = cycle();
  const off = { ...data, settings: { ...data.settings, trackingEnabled: false } };
  const match = matchBillCharge(doc(bill), "MONPAPOS", 100_000, date);
  const ended = { ...data, revenue: { ...data.revenue, endDate: "2026-11-03" } };
  for (const data of [off, ended]) {
    const result = applySms(data, sms(), now, match);
    assert.ok(result.skipped === "tracking_off" || result.skipped === "awaiting_cycle");
    assert.equal(result.billPayment?.billId, bill.id);
    assert.equal(result.data.expenses.length, 0);
    assert.equal(result.data.bankTransactions?.length, 1);
  }
});

test("a manually paid essential absorbs its MONPAPOS SMS without paying the next recurrence", () => {
  const paid = recordPayment(doc(bill), bill.id, 100_000, date, date);
  const data = applyEssentialCharge(cycle(), { billId: bill.id, occurrenceId: occurrenceId(bill.id, date), name: bill.name, amount: 100_000, date });
  const result = applySms(data, sms(), now, matchBillCharge(paid, "MONPAPOS", 100_000, date));
  assert.equal(result.data.expenses.length, 1);
  assert.equal(result.expense?.id, data.expenses[0].id);
  assert.ok(result.expense?.smsKey);
  assert.equal(result.billPayment, undefined);
});

test("explicit bill remarks override transfer guesses, but legacy guesses do not consume transfers or MONPAPOS", () => {
  const configured = { ...bill, remarks: "saving" };
  const result = applySms(cycle(), sms("to saving"), now, matchBillCharge(doc(configured), "to saving", 100_000, date));
  assert.equal(result.expense?.kind, "reserved");
  assert.equal(result.billPayment?.billId, bill.id);
  for (const remarks of ["to saving", "MONPAPOS"]) {
    const guessed = matchBillCharge(doc({ ...bill, remarks: "" }), remarks, 100_000, date);
    const result = applySms(cycle(), sms(remarks), now, guessed);
    assert.equal(result.billPayment, undefined);
    assert.notEqual(result.expense?.kind, "reserved");
  }
});
