import assert from "node:assert/strict";
import { test } from "node:test";
import { billAdvice } from "./lib/advice";
import { createDefaultSubscriptionsData, type Bill } from "./lib/types";
import { billCoveragePercent, billGuidance, dueText } from "./spend-card";

const bill: Bill = {
  id: "bill", name: "Internet", amount: 75000, category: "Internet & phone",
  frequency: "monthly", nextDue: "2026-09-27", anchorDay: 27,
  paused: false, autopay: false, notes: "", coverFromLeftoverDue: "2026-09-27",
};
const doc = { ...createDefaultSubscriptionsData(), bills: [bill] };

test("friendly due copy handles overdue, today, tomorrow, and plural days", () => {
  assert.equal(dueText(-1), "1 day overdue");
  assert.equal(dueText(0), "due today");
  assert.equal(dueText(1), "due tomorrow");
  assert.equal(dueText(5), "due in 5 days");
});

test("bill coverage percent is clamped and preserves unknown funding", () => {
  assert.equal(billCoveragePercent(100, 25), 25);
  assert.equal(billCoveragePercent(100, 150), 100);
  assert.equal(billCoveragePercent(100, -10), 0);
  assert.equal(billCoveragePercent(0, 0), 100);
  assert.equal(billCoveragePercent(100, null), null);
});

test("coverage copy includes spendable, zero-spend, and exact outcomes", () => {
  const covered = billAdvice(doc, 100000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(covered), /spendable after commitments is ₮25,000/);
  const short = billAdvice(doc, 35000, "2026-09-17", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(short), /4 zero-spend days will cover it/);
  const exact = billAdvice(doc, 75000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(exact), /covered exactly/);
});

test("guidance checks later deadlines even when the first bill is already funded", () => {
  const data = { ...doc, bills: [
    { ...bill, amount: 10000, nextDue: "2026-09-22", coverFromLeftoverDue: "2026-09-22" },
    { ...bill, id: "later", name: "Rent", amount: 100000, nextDue: "2026-09-23", coverFromLeftoverDue: "2026-09-23" },
  ] };
  const advice = billAdvice(data, 10000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(advice), /Rent is due tomorrow/);
  assert.doesNotMatch(billGuidance(advice), /will cover/);
});

test("a missed early deadline cannot be hidden by a recoverable total", () => {
  const data = { ...doc, bills: [
    { ...bill, amount: 20000, nextDue: "2026-09-22", coverFromLeftoverDue: "2026-09-22" },
    { ...bill, id: "later", amount: 20000, nextDue: "2026-09-27", coverFromLeftoverDue: "2026-09-27" },
  ] };
  assert.match(billGuidance(billAdvice(data, 0, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 })), /cannot fund/);
});

test("missing daily plan is uncertainty, not an impossible deadline", () => {
  assert.match(billGuidance(billAdvice(doc, 0, "2026-09-22")), /Set a daily spending plan/);
  assert.doesNotMatch(billGuidance(billAdvice(doc, 0, "2026-09-22")), /cannot fund/);
});

test("combined recovery names all bills when every deadline is achievable", () => {
  const data = { ...doc, bills: [bill, { ...bill, id: "second" }] };
  assert.match(billGuidance(billAdvice(data, 100000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 })), /5 zero-spend days will cover all marked bills by their deadlines/);
});


test("unknown funding windows and missing FX never promise recovery", () => {
  assert.match(billGuidance(billAdvice(doc, 0, "2026-09-22", "MNT", 10000)), /funding window/);
  const foreign = { ...doc, bills: [{ ...bill, currency: "USD" }] };
  assert.match(billGuidance(billAdvice(foreign, 100000, "2026-09-22")), /FX estimate/);
  const limited = billAdvice(doc, 0, "2026-09-22", "MNT", 10000, { endDate: "2026-09-23", remaining: 100000 });
  assert.match(billGuidance(limited), /cannot fund/);
  assert.doesNotMatch(billGuidance(limited), /will cover/);
});
