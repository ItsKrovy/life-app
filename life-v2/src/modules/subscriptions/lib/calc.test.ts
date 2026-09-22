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
