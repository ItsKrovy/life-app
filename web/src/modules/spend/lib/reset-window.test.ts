/**
 * Run: npx tsx src/modules/spend/lib/reset-window.test.ts
 */
import { format } from "date-fns";
import { addExpense } from "./apply-expense";
import { normalizeAppData } from "./appData";
import { buildSpendView } from "./mobile-snapshot";
import {
  confidentSpendBuffer,
  liveWindowExpenses,
  recoveryDays,
  todayRecoveryDays,
  totalOnDate,
} from "./stats";
import { canRestoreSpendWindow, restoreSpendWindow, resetSpendWindow, resetWindowPreview } from "./reset-window";
import { survivalSnapshot } from "./revenue";
import { createDefaultAppData, type AppData, type RevenueEntry } from "../types";

const now = new Date("2026-08-01T12:00:00.000Z");

function cycle(): AppData {
  const entry: RevenueEntry = {
    id: "rev1",
    amount: 300_000,
    receivedOn: "2026-08-01",
    createdAt: "2026-08-01T00:00:00.000Z",
  };
  return {
    ...createDefaultAppData(),
    revenue: {
      payday: 22,
      entries: [entry],
      endDate: "2026-08-10",
      spendFrom: "2026-08-01",
      setupMode: "balance",
      saveThisMonth: false,
    },
    budget: {
      dailyLimit: 30_000,
      updatedAt: "2026-08-01T00:00:00.000Z",
    },
  };
}

const overspent = addExpense(
  cycle(),
  {
    amount: 90_000,
    category: "food",
    note: "over",
    date: "2026-08-01",
    createdAt: now.toISOString(),
  },
  now,
).data;

const previewNoKeep = resetWindowPreview(overspent, 0, now)!;
const resetNoKeep = resetSpendWindow(overspent, { paydayKeep: 0, now });
const after = survivalSnapshot(resetNoKeep.revenue, resetNoKeep.expenses, now);
const afterBuffer = confidentSpendBuffer(
  after,
  resetNoKeep.expenses,
  resetNoKeep.budget.dailyLimit,
  now,
);
const later = new Date("2026-08-01T13:00:00.000Z");
const spentAfter = addExpense(
  resetNoKeep,
  {
    amount: 10_000,
    category: "food",
    note: "after reset",
    date: "2026-08-01",
    createdAt: later.toISOString(),
  },
  later,
).data;
const afterSpend = survivalSnapshot(spentAfter.revenue, spentAfter.expenses, later);

const keepPreview = resetWindowPreview(overspent, 100_000, now)!;
const resetKeep = resetSpendWindow(overspent, { paydayKeep: 100_000, now });
const keepSnap = survivalSnapshot(resetKeep.revenue, resetKeep.expenses, now);

const saved = addExpense(
  {
    ...cycle(),
    revenue: {
      ...cycle().revenue,
      entries: [
        {
          id: "rev1",
          amount: 1_000_000,
          receivedOn: "2026-08-01",
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: 150_000,
    },
    budget: { dailyLimit: 85_000, updatedAt: "2026-08-01T00:00:00.000Z" },
  },
  {
    amount: 90_000,
    category: "food",
    note: "over",
    date: "2026-08-01",
    createdAt: now.toISOString(),
  },
  now,
).data;
const resetSaved = resetSpendWindow(saved, { paydayKeep: 0, now });
const savedSnap = survivalSnapshot(resetSaved.revenue, resetSaved.expenses, now);

const checks: Array<[string, boolean]> = [
  ["90k on 30k needs 2 recovery days", recoveryDays(90_000, 1, 30_000) === 2],
  ["preview cash is remaining after the 90k", previewNoKeep.cashNow === 210_000],
  ["preview days left stay 10", previewNoKeep.daysLeft === 10],
  ["preview new limit is remaining ÷ days", previewNoKeep.newDailyLimit === 21_000],
  ["preview recovery days match the warning", previewNoKeep.recoveryDays === 2],
  ["reset does not archive expenses", resetNoKeep.expenses.length === overspent.expenses.length],
  ["reset does not change the recorded balance", resetNoKeep.revenue.entries[0]!.amount === 300_000],
  ["spendFrom becomes today", resetNoKeep.revenue.spendFrom === "2026-08-01"],
  ["countSpendAfter is set", Boolean(resetNoKeep.revenue.countSpendAfter)],
  ["new daily limit is 21k", resetNoKeep.budget.dailyLimit === 21_000],
  ["remaining stays 210k", after.remaining === 210_000],
  ["window spent resets to 0", after.spentThisCycle === 0],
  ["cycle start is today", Boolean(after.cycleStart && format(after.cycleStart, "yyyy-MM-dd") === "2026-08-01")],
  ["baseline matches the new even split", Math.round(after.baselineDaily) === 21_000],
  ["today's 90k is still in history", totalOnDate(resetNoKeep.expenses, now) === 90_000],
  ["today vs new limit recovery is 0 in the window", todayRecoveryDays(after.spentThisCycle, 21_000) === 0],
  ["leftover is one day's new cap", afterBuffer?.amount === 21_000],
  ["self-tax on the 90k stays", resetNoKeep.selfTax.accrued === 13_500],
  ["spend after reset counts", afterSpend.spentThisCycle === 10_000],
  ["remaining drops by the new spend", afterSpend.remaining === 200_000],
  ["keep preview holds 100k out of cash", keepPreview.newKeep === 100_000 && keepPreview.newPot === 110_000],
  ["keep preview limit is 11k", keepPreview.newDailyLimit === 11_000],
  ["reset stores payday keep", resetKeep.revenue.paydayKeep === 100_000],
  ["keep remaining is the new pot", keepSnap.remaining === 110_000],
  ["keep snapshot holds payday keep", keepSnap.paydayKeep === 100_000],
  ["savings reserved is 10% after reset", savedSnap.savingsReserved === 100_000],
  ["savings remaining does not double-count the transfer", savedSnap.remaining === 810_000],
  ["savings new limit is remaining ÷ days", resetSaved.budget.dailyLimit === 81_000],
];

const shifted = addExpense(
  cycle(),
  {
    amount: 90_000,
    category: "food",
    note: "sms",
    date: "2026-08-01",
    createdAt: "2026-08-01T20:00:00.000Z",
  },
  now,
).data;
const resetShifted = resetSpendWindow(shifted, { paydayKeep: 0, now });
const shiftedSnap = survivalSnapshot(
  resetShifted.revenue,
  resetShifted.expenses,
  now,
);
const shiftedView = buildSpendView(resetShifted, now);

const afterView = buildSpendView(resetNoKeep, now);

const normalized = normalizeAppData(resetKeep);
checks.push(
  ["normalize keeps payday keep", normalized.revenue.paydayKeep === 100_000],
  ["normalize keeps absorbed spend", (normalized.revenue.absorbedSpend ?? 0) > 0],
  ["normalize keeps countSpendAfter", Boolean(normalized.revenue.countSpendAfter)],
  [
    "cutoff covers future-stamped sms createdAt",
    (resetShifted.revenue.countSpendAfter ?? "") >= "2026-08-01T20:00:00.000Z",
  ],
  ["shifted sms remaining stays 210k", shiftedSnap.remaining === 210_000],
  ["shifted sms window spent is 0", shiftedSnap.spentThisCycle === 0],
  ["shifted sms today total is 0", shiftedView.todayTotal === 0],
  [
    "shifted sms recovery is 0",
    todayRecoveryDays(shiftedView.todayTotal, resetShifted.budget.dailyLimit) === 0,
  ],
  ["reset view today total is 0", afterView.todayTotal === 0],
  [
    "reset view recovery is 0",
    todayRecoveryDays(afterView.todayTotal, resetNoKeep.budget.dailyLimit) === 0,
  ],
  [
    "pre-reset spend is out of the live window",
    liveWindowExpenses(resetNoKeep.expenses, resetNoKeep.revenue).length === 0,
  ],
);

const originalCycle = {
  ...overspent,
  revenue: { ...overspent.revenue, paydayKeep: 20_000 },
  budget: { ...overspent.budget, dailyLimit: 28_000 },
};
const firstReset = resetSpendWindow(originalCycle, { paydayKeep: 100_000, now });
const laterSpend = addExpense(firstReset, {
  amount: 10_000, category: "food", note: "later", date: "2026-08-02",
  createdAt: "2026-08-02T12:00:00.000Z",
}, new Date("2026-08-02T12:00:00.000Z")).data;
const secondReset = resetSpendWindow(laterSpend, {
  paydayKeep: 50_000, now: new Date("2026-08-03T12:00:00.000Z"),
});
const restored = restoreSpendWindow(normalizeAppData(secondReset), new Date("2026-08-03T12:00:00.000Z"));
const restoredSnapshot = survivalSnapshot(restored.revenue, restored.expenses, new Date("2026-08-03T12:00:00.000Z"));
const legacyReset = { ...resetNoKeep, revenue: { ...resetNoKeep.revenue, windowBeforeReset: undefined } };
const legacyRestored = restoreSpendWindow(legacyReset, now);
checks.push(
  ["reset can be restored", canRestoreSpendWindow(firstReset)],
  ["multiple resets restore the original start", restored.revenue.spendFrom === "2026-08-01"],
  ["restoring keeps the end date", restored.revenue.endDate === originalCycle.revenue.endDate],
  ["restoring keeps expenses added after reset", restored.expenses.length === laterSpend.expenses.length],
  ["restoring includes both earlier and later spending", restoredSnapshot.spentThisCycle === 100_000],
  ["restoring restores the original keep", restored.revenue.paydayKeep === 20_000],
  ["restoring restores the original daily limit", restored.budget.dailyLimit === 28_000],
  ["restoring counts spending only once", restoredSnapshot.remaining === 180_000],
  ["restoring keeps self-tax", restored.selfTax.accrued === laterSpend.selfTax.accrued],
  ["restored window no longer offers restore", !canRestoreSpendWindow(restored)],
  ["restoring an untouched cycle is a no-op", restoreSpendWindow(originalCycle, now) === originalCycle],
  ["legacy reset restores cycle start", legacyRestored.revenue.spendFrom === "2026-08-01"],
  ["legacy reset recalculates original limit", legacyRestored.budget.dailyLimit === 30_000],
  ["legacy reset includes pre-reset expenses", survivalSnapshot(legacyRestored.revenue, legacyRestored.expenses, now).spentThisCycle === 90_000],
);

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, {
      previewNoKeep,
      remaining: after.remaining,
      spent: after.spentThisCycle,
      limit: resetNoKeep.budget.dailyLimit,
      leftover: afterBuffer?.amount,
      keepPreview,
      keepRemaining: keepSnap.remaining,
      savedRemaining: savedSnap.remaining,
      savedReserved: savedSnap.savingsReserved,
      savedLimit: resetSaved.budget.dailyLimit,
    });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ reset-window checks passed");
