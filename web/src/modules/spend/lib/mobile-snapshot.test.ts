/**
 * Run: npx tsx src/modules/spend/lib/mobile-snapshot.test.ts
 */
import { nowInTimeZone } from "../../../lib/timezone";
import { secretsMatch } from "../../../lib/secrets";
import { sanitizeEnvValue } from "../../../lib/pusher";
import { createDefaultAppData, type AppData, type RevenueEntry } from "../types";
import { addExpense } from "./apply-expense";
import { recalculateHardLimit } from "./revenue";
import { createDefaultSettings } from "../../savings/lib/defaults";
import type { ActionLogDoc } from "./action-log";
import {
  buildMobileSnapshot,
  buildRealtimePayload,
  buildSavingsSnapshot,
  buildSpendView,
} from "./mobile-snapshot";

const now = new Date("2026-08-16T12:00:00.000Z");

function cycle(amount: number, extras?: Partial<AppData>): AppData {
  const entry: RevenueEntry = {
    id: "rev1",
    amount,
    receivedOn: "2026-08-01",
    createdAt: "2026-08-01T00:00:00.000Z",
  };
  return {
    ...createDefaultAppData(),
    revenue: {
      payday: 22,
      entries: [entry],
      endDate: "2026-08-31",
      spendFrom: "2026-08-01",
      setupMode: "balance",
      saveThisMonth: false,
    },
    budget: {
      dailyLimit: 32_258,
      updatedAt: "2026-08-01T00:00:00.000Z",
    },
    ...extras,
  };
}

const withSpend = addExpense(cycle(1_000_000), {
  amount: 400_000,
  category: "food",
  note: "lunch",
  date: "2026-08-16",
  id: "exp-1",
  createdAt: "2026-08-16T03:00:00.000Z",
}).data;

const view = buildSpendView(withSpend, now);
const snapshot = buildMobileSnapshot({ spend: withSpend, now });
const realtime = buildRealtimePayload(snapshot);
const withLogs: ActionLogDoc = {
  version: 1,
  updatedAt: "2026-08-16T12:00:00.000Z",
  entries: [
    {
      id: "expense-added:exp-1",
      at: "2026-08-16T03:00:00.000Z",
      type: "expense_added",
      source: "ui",
      cycleId: "rev1",
      title: "Expense added",
    },
  ],
};
const logged = buildMobileSnapshot({ spend: withSpend, now, actionLog: withLogs });

function paydaySnapshot(keep: number | undefined) {
  const revenue = { ...withSpend.revenue, paydayKeep: keep };
  const spend = {
    ...withSpend,
    revenue,
    budget: {
      ...withSpend.budget,
      dailyLimit: recalculateHardLimit(1_000_000, revenue.endDate!, revenue, withSpend.expenses, now),
    },
  };
  return buildMobileSnapshot({ spend, now });
}
const beforeClearingKeep = paydaySnapshot(200_000);
const afterClearingKeep = paydaySnapshot(undefined);

const prioritySpend = cycle(1_000_000, { wishes: [
  { id: "older", name: "Cable", amount: 10_000, createdAt: "2026-08-01T00:00:00.000Z" },
  { id: "priority", name: "Monitor", amount: 2_000_000, createdAt: "2026-08-08T00:00:00.000Z", priority: true },
] });
const prioritySnapshot = buildMobileSnapshot({ spend: prioritySpend, now });
const clearedPriorityView = buildSpendView({
  ...prioritySpend, wishes: prioritySpend.wishes.map(w => ({ ...w, priority: false })),
}, now);
const loanDefaults = { amount: 100_000, note: "", createdAt: "2026-08-01T00:00:00.000Z" };
const loanPriorityView = buildMobileSnapshot({ spend: { ...prioritySpend, loans: [
  { ...loanDefaults, id: "latest", dueDate: "2026-08-31" },
  { ...loanDefaults, id: "middle", dueDate: "2026-08-25" },
  { ...loanDefaults, id: "soonest", dueDate: "2026-08-20" },
  { ...loanDefaults, id: "paid", dueDate: "2026-08-10", paidAt: "2026-08-10T00:00:00.000Z" },
] }, now }).spend;

const checks: Array<[string, boolean]> = [
  ["mobile tracks prioritized goal over cheaper covered goal", prioritySnapshot.spend.wishes.next?.id === "priority"],
  ["mobile advice describes prioritized goal", prioritySnapshot.spend.wishes.advice?.id === "priority"],
  ["mobile receives saved priority flag", prioritySnapshot.spend.wishes.next?.priority === true],
  ["mobile returns to ordinary goal when priority cleared", clearedPriorityView.wishes.next?.id === "older"],
  ["mobile keeps wishlist paused for loans", loanPriorityView.wishes.next === null && loanPriorityView.wishes.paused],
  ["mobile picks the earliest unpaid loan", loanPriorityView.loans.next?.id === "soonest"],
  ["mobile lists unpaid loans by due date", loanPriorityView.loans.pending.map(loan => loan.id).join() === "soonest,middle,latest"],
  ["mobile advice follows the same due-date order", loanPriorityView.loans.advice.map(advice => advice.id).join() === "soonest,middle,latest"],
  ["secrets match", secretsMatch("abc", "abc")],
  ["secrets reject length mismatch", !secretsMatch("ab", "abc")],
  ["secrets reject null", !secretsMatch(null, "abc")],
  ["secrets reject different value", !secretsMatch("abd", "abc")],
  ["env strips double quotes", sanitizeEnvValue('"ap4"') === "ap4"],
  ["env strips single quotes", sanitizeEnvValue("'ap4'") === "ap4"],
  ["env trims spaces around quoted values", sanitizeEnvValue('  "e94453"  ') === "e94453"],
  ["env leaves bare values", sanitizeEnvValue("ap4") === "ap4"],
  ["env empty", sanitizeEnvValue("") === ""],
  ["today total is the logged spend", view.todayTotal === 400_000],
  ["month total includes today", view.monthTotal === 400_000],
  ["survival is active", view.survival.status === "active"],
  ["remaining is balance minus spend", view.survival.remaining === 600_000],
  ["payday keep defaults to 0", view.survival.paydayKeep === 0],
  ["mobile snapshot includes payday keep", beforeClearingKeep.spend.survival.paydayKeep === 200_000],
  ["cleared payday keep reaches mobile snapshot", afterClearingKeep.spend.survival.paydayKeep === 0],
  ["clearing payday keep increases mobile daily limit", afterClearingKeep.spend.dailyLimit > beforeClearingKeep.spend.dailyLimit],
  ["clearing payday keep increases mobile daily survival", afterClearingKeep.spend.survival.dailySurvival > beforeClearingKeep.spend.survival.dailySurvival],
  ["days left through Aug 31", view.survival.daysLeft === 16],
  ["cycle start serialized", view.survival.cycleStart === "2026-08-01"],
  ["end date serialized", view.survival.endDate === "2026-08-31"],
  ["leftover is unused planned spend", (view.leftover?.amount ?? -1) >= 0],
  ["can spend matches leftover", view.canSpend === view.leftover?.amount],
  ["latest expense is the food row", view.latestExpense?.id === "exp-1"],
  ["self-tax is absent from the mobile snapshot", !("selfTax" in view)],
  ["tracking defaults on", view.trackingEnabled === true],
  ["snapshot includes raw expenses", snapshot.spend.expenses.length === 1],
  ["snapshot action log defaults empty", snapshot.actionLog.entries.length === 0],
  ["snapshot includes action log entries", logged.actionLog.entries.length === 1],
  ["snapshot action log has cycle id", logged.actionLog.currentCycleId === "rev1"],
  ["realtime omits action log", !("actionLog" in realtime)],
  ["snapshot includes budget", snapshot.spend.budget.dailyLimit === 32_258],
  ["snapshot includes revenue", snapshot.spend.revenue.endDate === "2026-08-31"],
  ["added expenses default to latest", snapshot.addedExpenses[0]?.id === "exp-1"],
  ["realtime keeps latest expense", realtime.latestExpense?.id === "exp-1"],
  ["category breakdown has food", view.categoryBreakdown[0]?.category === "food"],
  ["daily series has 14 days", view.dailySeries.length === 14],
  ["categories catalog is present", view.categories.length === 9],
  ["foresee covers remaining days", view.foresee.length === 16],
  ["foresee day 1 average is today", view.foresee[0]?.averageDaily === 400_000],
  ["foresee day 4 averages today down", Math.round(view.foresee[3]?.averageDaily ?? 0) === 100_000],
  ["foresee day 1 leftover matches unused plan", view.foresee[0]?.leftover === view.canSpend],
];

const overPaceData = addExpense(cycle(1_000_000), {
  amount: 600_000,
  category: "food",
  note: "over",
  date: "2026-08-16",
  id: "exp-over",
  createdAt: "2026-08-16T03:00:00.000Z",
}).data;
const overView = buildSpendView(overPaceData, now);
checks.push(
  ["overspend foresee uses the cycle average", Math.round(overView.foresee[0]?.averageDaily ?? 0) === 37_500],
  ["overspend foresee spans elapsed days", overView.foresee[0]?.averagedOver === 16],
  ["overspend foresee day 1 is over the limit", overView.foresee[0]?.underLimit === false],
  ["overspend foresee recovers after idle days", overView.foresee[8]?.underLimit === true],
);

const lateUtc = new Date("2026-08-16T16:30:00.000Z");
const utcNow = nowInTimeZone("UTC", lateUtc);
const ulaanbaatarNow = nowInTimeZone("Asia/Ulaanbaatar", lateUtc);
const nextDaySpend = addExpense(cycle(1_000_000), {
  amount: 50_000,
  category: "food",
  note: "after midnight",
  date: "2026-08-17",
  id: "exp-next",
  createdAt: lateUtc.toISOString(),
}).data;
const utcView = buildSpendView(nextDaySpend, utcNow);
const zonedView = buildSpendView(nextDaySpend, ulaanbaatarNow);

checks.push(
  ["UTC 16:30 is still Aug 16", utcView.todayTotal === 0],
  ["Ulaanbaatar 00:30 is Aug 17", zonedView.todayTotal === 50_000],
);

const savingsSettings = {
  ...createDefaultSettings(),
  balance: 1_310_907.25,
  annualRate: 12.7,
  monthlyRate: 1.06,
  effectiveAnnualRate: 13.35,
  accrualOpeningBalance: { amount: 1_310_907.25, effectiveDate: "2026-09-01" },
};
const savingsSnap = buildSavingsSnapshot(
  savingsSettings,
  new Date(2026, 8, 7),
);
checks.push(
  [
    "compound daily uses 12.7%/365 not monthly/30",
    savingsSnap?.dailyInterest === 456.12,
  ],
  [
    "mobile monthly value includes only completed bank days",
    savingsSnap?.monthlyGrossInterest === 2_736.72,
  ],
);

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, {
      todayTotal: view.todayTotal,
      remaining: view.survival.remaining,
      daysLeft: view.survival.daysLeft,
      leftover: view.leftover,
      canSpend: view.canSpend,
      latest: view.latestExpense?.id,
    });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ mobile snapshot checks passed");

const depletedView = buildSpendView(cycle(0), now);
const changedTarget = buildSpendView({ ...withSpend, budget: { ...withSpend.budget, dailyLimit: 999_999 } }, now);
if (view.dailyLimit !== 32_258 || view.survival.dailySurvival !== 37_500 || changedTarget.dailyLimit !== view.dailyLimit) {
  throw new Error("Active balance warnings must use the full cycle plan, ignoring the saved hard limit");
}
if (overView.dailyLimit !== view.dailyLimit || overView.survival.dailySurvival !== 25_000 || depletedView.dailyLimit !== 0 || !depletedView.hasHardLimit) {
  throw new Error("Ordinary spending changes remaining cash and depleted balances retain warnings");
}
if (realtime.spend.dailyLimit !== view.dailyLimit) {
  throw new Error("Realtime expense notifications must carry the cycle limit");
}
