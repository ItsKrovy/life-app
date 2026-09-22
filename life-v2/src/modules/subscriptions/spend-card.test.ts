import assert from "node:assert/strict";
import { test } from "node:test";
import { billAdvice } from "./lib/advice";
import { createDefaultSubscriptionsData, type Bill } from "./lib/types";
import { billGuidance, dueText } from "./spend-card";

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

test("coverage copy includes spendable, zero-spend, and exact outcomes", () => {
  const covered = billAdvice(doc, 100000, "2026-09-22", "MNT", 10000);
  assert.match(billGuidance(covered), /spendable after marked bills is ₮25,000/);
  const short = billAdvice(doc, 35000, "2026-09-17", "MNT", 10000);
  assert.match(billGuidance(short), /4 zero-spend days will cover it/);
  const exact = billAdvice(doc, 75000, "2026-09-22", "MNT", 10000);
  assert.match(billGuidance(exact), /covered exactly/);
});
