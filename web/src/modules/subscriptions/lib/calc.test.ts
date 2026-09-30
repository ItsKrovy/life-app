import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceDue,
  daysUntil,
  monthlyCost,
  recordPayment,
  undoPayment,
} from "./calc";
import {
  createDefaultSubscriptionsData,
  normalizeSubscriptionsData,
  validDate,
  type Bill,
  type ServiceWindow,
} from "./types";
const bill: Bill = {
  id: "electricity",
  name: "Electricity",
  amount: 50000,
  category: "Utilities",
  frequency: "monthly",
  nextDue: "2024-01-31",
  anchorDay: 31,
  paused: false,
  autopay: false,
  notes: "",
};
test("month-end recurrence preserves day across leap February and year boundaries", () => {
  assert.equal(advanceDue(bill), "2024-02-29");
  assert.equal(advanceDue({ ...bill, nextDue: "2024-02-29" }), "2024-03-31");
  assert.equal(advanceDue({ ...bill, nextDue: "2024-12-31" }), "2025-01-31");
  assert.equal(advanceDue({ ...bill, nextDue: "2025-01-31" }), "2025-02-28");
  assert.equal(
    advanceDue({
      ...bill,
      nextDue: "2024-02-29",
      anchorDay: 29,
      frequency: "yearly",
    }),
    "2025-02-28",
  );
});
test("estimates normalize annual charges and exclude paused bills", () => {
  assert.equal(
    monthlyCost([
      bill,
      { ...bill, id: "annual", frequency: "yearly", amount: 120000 },
      { ...bill, paused: true },
    ]),
    60000,
  );
  assert.equal(daysUntil("2026-09-18", "2026-09-19"), -1);
});
test("payment records actual amount, advances one overdue cycle, rejects stale duplicate and supports undo", () => {
  const markedBill = { ...bill, coverFromLeftoverDue: bill.nextDue };
  const data = { ...createDefaultSubscriptionsData(), bills: [markedBill] };
  const paid = recordPayment(data, bill.id, 42000, "2024-04-01", bill.nextDue);
  assert.equal(paid.bills[0].nextDue, "2024-02-29");
  assert.equal(paid.payments[0].amount, 42000);
  assert.equal(paid.bills[0].amount, 50000);
  assert.equal(paid.bills[0].coverFromLeftoverDue, undefined);
  assert.equal(paid.payments[0].coverFromLeftoverDue, bill.nextDue);
  assert.equal(
    recordPayment(paid, bill.id, 42000, "2024-04-01", bill.nextDue),
    paid,
  );
  assert.deepEqual(undoPayment(paid, paid.payments[0].id).bills, data.bills);
  const second = recordPayment(
    paid,
    bill.id,
    43000,
    "2024-04-01",
    "2024-02-29",
  );
  assert.equal(undoPayment(second, paid.payments[0].id), second);
  assert.equal(
    undoPayment(
      { ...paid, bills: [{ ...paid.bills[0], nextDue: "2024-06-01" }] },
      paid.payments[0].id,
    ).payments.length,
    1,
  );
});
test("invalid persisted rows are filtered and invalid dates rejected", () => {
  assert.equal(validDate("2025-02-29"), false);
  const normalized = normalizeSubscriptionsData({
    bills: [bill, null, { ...bill, amount: -1 }],
    payments: [null],
  });
  assert.equal(normalized.bills.length, 1);
  assert.equal(normalized.payments.length, 0);
});
test("service period repeats with a payment and undo restores the previous rule", () => {
  const custom: ServiceWindow = {
    kind: "custom", start: "2026-09-01", end: "2026-09-30", startDay: 1, endDay: 30,
  };
  const current = { ...bill, nextDue: "2026-10-10", anchorDay: 10, serviceWindow: custom };
  const data = { ...createDefaultSubscriptionsData(), bills: [current] };
  const paid = recordPayment(data, current.id, 42000, "2026-10-10", current.nextDue);
  assert.equal(paid.payments[0].periodStart, "2026-09-01");
  assert.equal(paid.payments[0].periodEnd, "2026-09-30");
  assert.deepEqual(paid.bills[0].serviceWindow, {
    kind: "custom", start: "2026-10-01", end: "2026-10-30", startDay: 1, endDay: 30,
  });
  const undone = undoPayment(paid, paid.payments[0].id);
  assert.equal(undone.bills[0].nextDue, current.nextDue);
  assert.deepEqual(undone.bills[0].serviceWindow, custom);

  const monthEnd = {
    ...bill,
    serviceWindow: { kind: "custom" as const, start: "2024-01-31", end: "2024-01-31", startDay: 31, endDay: 31 },
  };
  const first = recordPayment(
    { ...createDefaultSubscriptionsData(), bills: [monthEnd] },
    monthEnd.id, 1, "2024-02-01", monthEnd.nextDue,
  );
  assert.equal(first.bills[0].serviceWindow && "start" in first.bills[0].serviceWindow && first.bills[0].serviceWindow.start, "2024-02-29");
  const second = recordPayment(first, monthEnd.id, 1, "2024-03-01", "2024-02-29");
  assert.equal(second.bills[0].serviceWindow && "start" in second.bills[0].serviceWindow && second.bills[0].serviceWindow.start, "2024-03-31");

  const prepaid = { ...current, serviceWindow: { kind: "prepaid" as const } };
  const prepaidPaid = recordPayment(
    { ...createDefaultSubscriptionsData(), bills: [prepaid] },
    prepaid.id, 1, "2026-10-10", prepaid.nextDue,
  );
  assert.equal(prepaidPaid.payments[0].periodStart, "2026-10-10");
  assert.equal(prepaidPaid.payments[0].periodEnd, "2026-11-09");
  assert.deepEqual(prepaidPaid.bills[0].serviceWindow, { kind: "prepaid" });
  assert.deepEqual(undoPayment(prepaidPaid, prepaidPaid.payments[0].id).bills[0].serviceWindow, { kind: "prepaid" });
});

test("a payment can set or clear the service rule, and undo puts the old rule back", () => {
  const data = { ...createDefaultSubscriptionsData(), bills: [bill] };
  const paid = recordPayment(data, bill.id, 1, "2024-02-01", bill.nextDue, undefined, { kind: "previous-calendar" });
  assert.equal(paid.payments[0].periodStart, "2023-12-01");
  assert.equal(paid.payments[0].periodEnd, "2023-12-31");
  assert.deepEqual(paid.bills[0].serviceWindow, { kind: "previous-calendar" });
  assert.equal(undoPayment(paid, paid.payments[0].id).bills[0].serviceWindow, undefined);

  const withRule = { ...bill, serviceWindow: { kind: "calendar" as const } };
  const cleared = recordPayment(
    { ...createDefaultSubscriptionsData(), bills: [withRule] },
    withRule.id, 1, "2024-02-01", withRule.nextDue, undefined, null,
  );
  assert.equal(cleared.payments[0].periodStart, undefined);
  assert.equal(cleared.bills[0].serviceWindow, undefined);
  assert.deepEqual(undoPayment(cleared, cleared.payments[0].id).bills[0].serviceWindow, { kind: "calendar" });
});

test("normalization keeps a valid service period and drops a broken one", () => {
  const kept = normalizeSubscriptionsData({
    bills: [{ ...bill, serviceWindow: { kind: "previous-calendar" } }],
    payments: [{
      id: "pay", billId: bill.id, name: bill.name, amount: 1,
      dueDate: bill.nextDue, paidOn: "2024-02-01", nextDue: "2024-02-29",
      periodStart: "2023-12-01", periodEnd: "2023-12-31",
      previousServiceWindow: null,
    }],
  });
  assert.deepEqual(kept.bills[0].serviceWindow, { kind: "previous-calendar" });
  assert.equal(kept.payments[0].periodStart, "2023-12-01");
  assert.equal(kept.payments[0].previousServiceWindow, null);
  const custom = normalizeSubscriptionsData({
    bills: [{ ...bill, serviceWindow: { kind: "custom", start: "2024-01-01", end: "2024-01-31" } }],
  });
  assert.deepEqual(custom.bills[0].serviceWindow, {
    kind: "custom", start: "2024-01-01", end: "2024-01-31", startDay: 1, endDay: 31,
  });
  for (const serviceWindow of [
    { kind: "custom", start: "2024-02-01", end: "2024-01-01" },
    { kind: "custom", start: "broken", end: "2024-01-31" },
    { kind: "weekly" },
  ]) {
    assert.equal(normalizeSubscriptionsData({ bills: [{ ...bill, serviceWindow }] }).bills[0].serviceWindow, undefined);
  }
});

test("normalization keeps only a valid active current-occurrence marker", () => {
  const valid = normalizeSubscriptionsData({ bills: [{ ...bill, coverFromLeftoverDue: bill.nextDue }] });
  assert.equal(valid.bills[0].coverFromLeftoverDue, bill.nextDue);
  for (const candidate of [
    { ...bill, coverFromLeftoverDue: "broken" },
    { ...bill, coverFromLeftoverDue: "2024-02-29" },
    { ...bill, coverFromLeftoverDue: bill.nextDue, paused: true },
  ]) {
    assert.equal(normalizeSubscriptionsData({ bills: [candidate] }).bills[0].coverFromLeftoverDue, undefined);
  }
});
