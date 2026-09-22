import assert from "node:assert/strict";
import { test } from "node:test";
import { billAdvice } from "./advice";
import { createDefaultSubscriptionsData, type Bill } from "./types";

const bill: Bill = {
  id: "power", name: "Electricity", amount: 150000,
  nextDue: "2026-09-20", anchorDay: 20, frequency: "monthly",
  category: "Utilities", paused: false, autopay: false, notes: "",
};
const doc = (...bills: Bill[]) => ({ ...createDefaultSubscriptionsData(), bills });
const marked = (value: Bill): Bill => ({ ...value, coverFromLeftoverDue: value.nextDue });

test("bills due within ten days are automatically covered from leftover", () => {
  const advice = billAdvice(doc(bill), 200000, "2026-09-19", "MNT", 10000);
  assert.equal(advice.dueSoonCount, 1);
  assert.equal(advice.markedCount, 1);
  assert.equal(advice.spendableAfterBills, 50000);
});

test("future bills warn at ten days, but remain unheld before the window", () => {
  const future = { ...bill, nextDue: "2026-09-29", amount: 150000 };
  const early = billAdvice(doc(future), 100000, "2026-09-18", "MNT", 10000);
  assert.equal(early.markedCount, 0);
  assert.equal(early.spendableAfterBills, 100000);
  const window = billAdvice(doc(future), 100000, "2026-09-19", "MNT", 10000);
  assert.equal(window.markedCount, 1);
  assert.equal(window.shortfall, 50000);
  assert.equal(window.marked[0].achievableByDue, true);
});

test("marked bills support full, exact, and recoverable shortfall coverage", () => {
  assert.equal(billAdvice(doc(marked(bill)), 200000, "2026-09-19").spendableAfterBills, 50000);
  assert.equal(billAdvice(doc(marked(bill)), 150000, "2026-09-19").spendableAfterBills, 0);
  const short = billAdvice(doc(marked({ ...bill, nextDue: "2026-09-29", coverFromLeftoverDue: "2026-09-29" })), 110000, "2026-09-19", "MNT", 10000);
  assert.equal(short.shortfall, 40000);
  assert.equal(short.zeroSpendDays, 4);
  assert.equal(short.marked[0].achievableByDue, true);
  assert.equal(short.dueSoonCount, 1);
});

test("combined allocation is due-date then id order and overdue marks remain held", () => {
  const later = marked({ ...bill, id: "z", amount: 100000, nextDue: "2026-09-25" });
  const earlier = marked({ ...bill, id: "a", amount: 100000, nextDue: "2026-09-18" });
  const advice = billAdvice(doc(later, earlier), 150000, "2026-09-19", "MNT", 10000);
  assert.deepEqual(advice.marked.map((item) => item.id), ["a", "z"]);
  assert.deepEqual(advice.marked.map((item) => item.allocated), [100000, 50000]);
  assert.equal(advice.markedTotal, 200000);
  assert.equal(advice.overdueCount, 1);
});

test("paused, stale markers, unknown balances, currency and FX never claim coverage", () => {
  const stale = { ...bill, nextDue: "2026-10-20", coverFromLeftoverDue: "2026-08-20" };
  assert.equal(billAdvice(doc(stale), 200000, "2026-09-19").markedCount, 0);
  assert.equal(billAdvice(doc(marked({ ...bill, paused: true })), 200000, "2026-09-19").markedCount, 0);
  assert.equal(billAdvice(doc(marked(bill)), null, "2026-09-19").shortfall, null);
  assert.equal(billAdvice(doc(marked(bill)), 200000, "2026-09-19", "USD").spendableAfterBills, null);
  const foreign = marked({ ...bill, currency: "USD", conversion: undefined });
  assert.equal(billAdvice(doc(foreign), 200000, "2026-09-19").marked[0].coverage, "unknown");
});

test("missing daily plan never invents recovery days and impossible pace is urgent", () => {
  assert.equal(billAdvice(doc(marked(bill)), 100000, "2026-09-19", "MNT", 0).zeroSpendDays, null);
  const urgent = billAdvice(doc(marked(bill)), 100000, "2026-09-19", "MNT", 10000);
  assert.equal(urgent.zeroSpendDays, 5);
  assert.equal(urgent.marked[0].achievableByDue, false);
});
