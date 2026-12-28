import assert from "node:assert/strict";
import test from "node:test";
import { billAdvice, isBillCovered } from "./advice";
import { hourlyForecasts, monthlyCost, paymentSchedules, projectedOccurrences, recordPayment, undoPayment, unpaidSchedules } from "./calc";
import { matchBillCharge } from "./reserve";
import { hourlyProjection, hourlyRefill } from "./hourly";
import { normalizeSubscriptionsData } from "./types";

const credit = { observedAt: "2026-12-14T14:30:00.000Z", balance: "8.5678", threshold: "1.00", rate: "3.7839" };

test("the first deduction strictly below the threshold sets the Ulaanbaatar due date", () => {
  assert.deepEqual(hourlyRefill(credit), { dueAt: "2026-12-14T17:30:00.000Z", nextDue: "2026-12-15" });
  assert.equal(hourlyRefill({ ...credit, balance: "1.00" })?.dueAt, "2026-12-14T15:30:00.000Z");
  assert.equal(hourlyRefill({ ...credit, balance: ".9999" })?.dueAt, credit.observedAt);
  assert.equal(hourlyRefill({ ...credit, rate: "0" }), null);
  assert.equal(hourlyRefill({ ...credit, rate: "-1" }), null);
  assert.equal(hourlyRefill({ ...credit, threshold: "" }), null);
  assert.equal(hourlyRefill({ ...credit, balance: "999999999999", rate: ".000000000001" }), null);
});

test("an hourly balance produces a single forecast without automatic payments or recurring debt", () => {
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", frequency: "hourly",
    amount: 17.95, nextDue: "2000-01-01", hourlyCredit: credit }] });
  assert.equal(data.bills[0]?.nextDue, "2026-12-15");
  assert.equal(data.bills[0]?.essential, false);
  assert.equal(projectedOccurrences(data, "2026-12-14", "2027-10-01").length, 1);
  assert.equal(projectedOccurrences(data, "2026-12-16", "2027-10-01").length, 0);
  assert.equal(unpaidSchedules(data).length, 0);
  assert.equal(paymentSchedules(data).length, 1);
  assert.equal(matchBillCharge(data, "Compute", 17.95, "2026-12-15"), null);
  assert.equal(monthlyCost(data.bills), 0);
  assert.equal(recordPayment(data, "compute", 17.95, "2026-12-15", "2026-12-15"), data);
  const advice = billAdvice(data, 100, "2026-12-14");
  assert.equal(advice.next?.estimatedAt, "2026-12-14T17:30:00.000Z");
  assert.equal(advice.dueSoonTotal, 17.95);
  assert.equal(advice.overdueCount, 0);
  assert.equal(billAdvice(data, 100, "2026-12-16").next, null);
  assert.equal(billAdvice({ ...data, bills: [{ ...data.bills[0], paused: true }] }, 100, "2026-12-14").next, null);
});

test("hourly payments renew the forecast, preserve observations and distinguish same-day refills through reload and undo", () => {
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", frequency: "hourly",
    amount: 5000, hourlyCredit: credit, essential: true }] });
  const due = data.bills[0].nextDue;
  const pay = (state: typeof data, id: string) => recordPayment(state, "compute", 5123.45, "2026-12-15", state.bills[0].nextDue,
    undefined, undefined, { id, occurredAt: "2026-12-14T17:31:00.000Z" });
  const paid = pay(data, "debit");
  assert.equal(pay(paid, "debit"), paid);
  assert.deepEqual(paid.bills[0].hourlyCredit, credit);
  assert.equal(hourlyProjection(paid.bills[0], paid.payments)?.balance, "4997.2161");
  assert.equal(hourlyForecasts(paid).length, 1);
  assert.ok(paid.bills[0].nextDue > due);
  assert.equal(paid.payments[0].nextDue, paid.bills[0].nextDue);
  assert.equal(paymentSchedules(paid).length, 1);
  const advice = billAdvice(paid, 10000, due, "MNT", null, null, { startDate: due, endDate: "2026-12-31" });
  assert.equal(advice.reservedFund.drawn, 5123.45);
  assert.equal(advice.reservedFund.required, 0);
  assert.equal(advice.dueSoonCount, 0);
  const twice = normalizeSubscriptionsData(JSON.parse(JSON.stringify(pay(paid, "second"))));
  assert.equal(twice.payments.length, 2);
  assert.equal(hourlyProjection({ ...twice.bills[0], amount: 2 }, twice.payments)?.balance, "9997.2161");
  assert.deepEqual(hourlyForecasts(undoPayment(twice, twice.payments[0].id)), hourlyForecasts(paid));
  assert.notEqual(twice.payments[0].occurrenceId, twice.payments[1].occurrenceId);
  const refreshed = normalizeSubscriptionsData({ ...twice, bills: [{ ...data.bills[0],
    hourlyCredit: { ...credit, balance: "100.00", observedAt: "2026-12-14T17:32:00.000Z" } }] });
  assert.equal(hourlyForecasts(refreshed)[0].bill.hourlyCredit?.balance, "100.00");
  const undone = undoPayment(refreshed, twice.payments[0].id);
  assert.deepEqual(undone.bills, refreshed.bills);
  assert.deepEqual(undone.payments, [twice.payments[1]]);
  assert.deepEqual(hourlyForecasts(undoPayment(paid, paid.payments[0].id)), hourlyForecasts(data));
});

test("a manual balance resolves earlier unpriced refills without converting cash debits into credit", () => {
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", frequency: "hourly",
    amount: 5, currency: "USD", hourlyCredit: credit }] });
  const [bill] = data.bills;
  const debit = { id: "cash", occurredAt: "2026-12-14T15:00:00.000Z" };
  const paid = recordPayment(data, bill.id, 18200, "2026-12-14", bill.nextDue, undefined, undefined, debit);
  assert.equal(hourlyProjection(bill, paid.payments)?.balance, "13.5678");
  assert.equal(hourlyProjection({ ...bill, currency: "EUR" }, paid.payments), null);
  const legacy = [{ ...paid.payments[0], hourlyExpense: debit }];
  assert.equal(hourlyProjection(bill, legacy), null);
  assert.deepEqual(hourlyForecasts({ ...data, payments: legacy }), []);
  const newer = { ...credit, balance: "15", observedAt: "2026-12-14T15:10:00.000Z" };
  assert.deepEqual(hourlyProjection({ ...bill, hourlyCredit: newer }, legacy), newer);
  assert.deepEqual(hourlyProjection(bill, [{ ...legacy[0], paidOn: "2026-12-13" }]), credit);
});

test("essential hourly bills reserve one refill within the cycle without doubling the commitment", () => {
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", frequency: "hourly",
    amount: 17.95, hourlyCredit: credit, essential: true }] });
  const [bill] = data.bills;
  const cycle = { startDate: "2026-12-01", endDate: "2026-12-15" };
  const advice = (today: string, endDate = cycle.endDate, bills = data.bills) =>
    billAdvice({ ...data, bills }, 100, today, "MNT", null, null, { ...cycle, endDate });

  assert.equal(bill.essential, true);
  assert.equal(advice("2026-12-01").reservedFund.required, 17.95);
  const current = advice("2026-12-14");
  assert.equal(current.reservedFund.required, 17.95);
  assert.equal(current.reservedFund.occurrenceCount, 1);
  assert.equal(current.markedTotal, 0);
  assert.equal(current.dueSoonTotal, 17.95);
  assert.equal(isBillCovered(bill, "2026-12-14", cycle), true);
  assert.equal(isBillCovered(bill, "2026-12-16", cycle), false);
  assert.equal(advice("2026-12-16", "2026-12-31").reservedFund.required, 0);
  assert.equal(advice("2026-12-14", "2026-12-14").reservedFund.required, 0);
  assert.equal(advice("2026-12-14", cycle.endDate, [{ ...bill, paused: true }]).reservedFund.required, 0);
  const optional = advice("2026-12-14", cycle.endDate, [{ ...bill, essential: false }]);
  assert.equal(optional.reservedFund.required, 0);
  assert.equal(optional.markedTotal, 17.95);
});
