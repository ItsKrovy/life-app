/**
 * Run: npx tsx src/modules/spend/lib/appData.test.ts
 */
import { normalizeAppData } from "./appData";
import type { Expense } from "../types";

function expense(id: string, createdAt: string, smsKey?: string): Expense {
  return {
    id,
    amount: 1000,
    category: "other",
    note: "shop",
    date: "2026-09-23",
    createdAt,
    smsKey,
  };
}

const normalized = normalizeAppData({
  expenses: [
    expense("old", "2026-09-23T01:00:00.000Z", "sms:1"),
    expense("new", "2026-09-23T01:00:01.000Z", "sms:1"),
    expense("other", "2026-09-23T02:00:00.000Z"),
    expense("other", "2026-09-23T02:00:00.000Z"),
  ],
});

const checks: Array<[string, boolean]> = [
  [
    "same bank SMS keeps the newer id",
    normalized.expenses.map((row) => row.id).join() === "new,other",
  ],
  ["duplicate id is stored once", normalized.expenses.length === 2],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, normalized.expenses.map((row) => row.id));
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ app data checks passed");
