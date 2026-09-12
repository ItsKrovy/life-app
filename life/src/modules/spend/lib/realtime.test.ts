/**
 * Run: npx tsx src/modules/spend/lib/realtime.test.ts
 */
import { createDefaultAppData, type Expense } from "../types";
import { expensesAddedSince } from "./realtime";

function expense(id: string, amount = 1000): Expense {
  return {
    id,
    amount,
    category: "food",
    note: id,
    date: "2026-09-06",
    createdAt: "2026-09-06T12:00:00.000Z",
  };
}

const previous = {
  ...createDefaultAppData(),
  expenses: [expense("a"), expense("b")],
};

const withNew = {
  ...previous,
  expenses: [expense("c", 4000), expense("a"), expense("b")],
};

const settingsOnly = {
  ...previous,
  settings: { ...previous.settings, currency: "USD" as const },
};

const firstSave = {
  ...createDefaultAppData(),
  expenses: [expense("first")],
};

const checks: Array<[string, boolean]> = [
  ["new row is detected", expensesAddedSince(previous, withNew).map((e) => e.id).join() === "c"],
  ["settings save is not a live add", expensesAddedSince(previous, settingsOnly).length === 0],
  ["same document is empty", expensesAddedSince(previous, previous).length === 0],
  ["missing previous treats all as new", expensesAddedSince(null, firstSave).map((e) => e.id).join() === "first"],
  ["empty next is empty", expensesAddedSince(previous, { expenses: [] }).length === 0],
  ["keeps newest-first order", expensesAddedSince(
    { expenses: [expense("old")] },
    { expenses: [expense("n1"), expense("n2"), expense("old")] },
  ).map((e) => e.id).join() === "n1,n2"],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label);
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ realtime checks passed");
