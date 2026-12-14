import assert from "node:assert/strict";
import test from "node:test";
import { billAdvice, isBillCovered } from "./advice";
import { monthlyCost, projectedOccurrences, recordPayment, unpaidSchedules } from "./calc";
import { hourlyRefill } from "./hourly";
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

test("an hourly balance produces a single upcoming forecast and cannot produce debt or payments", () => {
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", frequency: "hourly",
    amount: 17.95, nextDue: "2000-01-01", hourlyCredit: credit }] });
  assert.equal(data.bills[0]?.nextDue, "2026-12-15");
  assert.equal(data.bills[0]?.essential, false);
  assert.equal(projectedOccurrences(data, "2026-12-14", "2027-10-01").length, 1);
  assert.equal(projectedOccurrences(data, "2026-12-16", "2027-10-01").length, 0);
  assert.equal(unpaidSchedules(data).length, 0);
  assert.equal(monthlyCost(data.bills), 0);
  assert.equal(recordPayment(data, "compute", 17.95, "2026-12-15", "2026-12-15"), data);
  const advice = billAdvice(data, 100, "2026-12-14");
  assert.equal(advice.next?.estimatedAt, "2026-12-14T17:30:00.000Z");
  assert.equal(advice.dueSoonTotal, 17.95);
  assert.equal(advice.overdueCount, 0);
  assert.equal(billAdvice(data, 100, "2026-12-16").next, null);
  assert.equal(billAdvice({ ...data, bills: [{ ...data.bills[0], paused: true }] }, 100, "2026-12-14").next, null);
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
