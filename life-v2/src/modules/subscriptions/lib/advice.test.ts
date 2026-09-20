import assert from "node:assert/strict";
import { test } from "node:test";
import { billAdvice } from "./advice";
import { createDefaultSubscriptionsData, type Bill } from "./types";
const bill: Bill = {
  id: "power",
  name: "Electricity",
  amount: 150000,
  nextDue: "2026-09-20",
  anchorDay: 20,
  frequency: "monthly",
  category: "Utilities",
  paused: false,
  autopay: false,
  notes: "",
};
const doc = (...bills: Bill[]) => ({
  ...createDefaultSubscriptionsData(),
  bills,
});
test("reserves combined upcoming bills, reports shortfall, excludes paused bills", () => {
  const advice = billAdvice(
    doc(
      bill,
      { ...bill, id: "internet", amount: 50000 },
      { ...bill, paused: true },
    ),
    175000,
    "2026-09-19",
  );
  assert.equal(advice.dueSoonTotal, 200000);
  assert.equal(advice.shortfall, 25000);
  assert.equal(advice.safeToSpend, 0);
  assert.equal(advice.dueSoonCount, 2);
});
test("includes overdue cycles without losing month-end billing day", () => {
  const advice = billAdvice(
    doc({ ...bill, nextDue: "2026-01-31", anchorDay: 31 }),
    500000,
    "2026-03-25",
  );
  assert.equal(advice.dueSoonCount, 3);
  assert.equal(advice.overdueCount, 2);
  assert.equal(advice.safeToSpend, 50000);
});
test("paid, deleted and distant bills do not reserve funds; annual bill counts only once", () => {
  assert.equal(
    billAdvice(doc({ ...bill, nextDue: "2026-10-20" }), 200000, "2026-09-19")
      .dueSoonTotal,
    0,
  );
  assert.equal(billAdvice(doc(), 200000, "2026-09-19").next, null);
  assert.equal(
    billAdvice(doc({ ...bill, frequency: "yearly" }), 200000, "2026-09-19")
      .safeToSpend,
    50000,
  );
});
test("missing balance and currency mismatch never claim coverage", () => {
  assert.equal(billAdvice(doc(bill), null, "2026-09-19").shortfall, null);
  assert.equal(
    billAdvice(doc(bill), 1000000, "2026-09-19", "USD").safeToSpend,
    null,
  );
});
