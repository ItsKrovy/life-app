/**
 * Run: npx tsx src/modules/spend/lib/overspend.test.ts
 */
import { addExpense } from "./apply-expense";
import { maybeLowerDailyLimit, recalculateHardLimit, survivalSnapshot } from "./revenue";
import { foreseeThroughEnd, recoveryDays, spendBuffer, confidentSpendBuffer } from "./stats";
import { createDefaultAppData, type AppData, type RevenueEntry } from "../types";

const now = new Date("2026-08-01T12:00:00.000Z");

function cycle(mode: AppData["settings"]["overspendMode"]): AppData {
  const entry: RevenueEntry = {
    id: "rev1",
    amount: 100_000,
    receivedOn: "2026-08-01",
    createdAt: "2026-08-01T00:00:00.000Z",
  };
  return {
    ...createDefaultAppData(),
    settings: {
      currency: "MNT",
      trackingEnabled: true,
      overspendMode: mode,
    },
    revenue: {
      payday: 22,
      entries: [entry],
      endDate: "2026-08-10",
      spendFrom: "2026-08-01",
      setupMode: "balance",
      saveThisMonth: false,
    },
    budget: {
      dailyLimit: 10_000,
      updatedAt: "2026-08-01T00:00:00.000Z",
    },
  };
}

const recover = addExpense(cycle("recover"), {
  amount: 30_000,
  category: "food",
  note: "over",
  date: "2026-08-01",
  createdAt: now.toISOString(),
}, now);
const recalculate = addExpense(cycle("recalculate"), {
  amount: 30_000,
  category: "food",
  note: "over",
  date: "2026-08-01",
  createdAt: now.toISOString(),
}, now);
const under = addExpense(cycle("recalculate"), {
  amount: 5_000,
  category: "food",
  note: "ok",
  date: "2026-08-01",
  createdAt: now.toISOString(),
}, now);
const recoverDays = recoveryDays(30_000, 1, 10_000);
const noOp = maybeLowerDailyLimit(cycle("recover"), now);

const overWindow = foreseeThroughEnd({
  todaySpend: 70_000,
  dailyLimit: 50_000,
  remaining: 500_000,
  daysLeft: 10,
  leftoverToday: 0,
  dailyPlan: 50_000,
  today: now,
  windowSpent: 250_000,
  windowDays: 3,
});
const todayOnly = foreseeThroughEnd({
  todaySpend: 250_000,
  dailyLimit: 50_000,
  remaining: 500_000,
  daysLeft: 10,
  leftoverToday: 0,
  dailyPlan: 50_000,
  today: now,
  windowSpent: 100_000,
  windowDays: 10,
});
const windowRecover = recoveryDays(250_000, 3, 50_000);
// 2M pot / 10 days = 200k/day plan, hard limit 100k, spent 150k on day 1.
const planOverLimit = foreseeThroughEnd({
  todaySpend: 150_000,
  dailyLimit: 100_000,
  remaining: 1_850_000,
  daysLeft: 10,
  leftoverToday: 0,
  dailyPlan: 200_000,
  today: now,
  windowSpent: 150_000,
  windowDays: 1,
});

const keepNow = new Date("2026-08-01T12:00:00.000Z");
const keepBase = cycle("recover");
keepBase.revenue.endDate = "2026-08-10";
keepBase.revenue.entries = [
  {
    id: "rev1",
    amount: 1_000_000,
    receivedOn: "2026-08-01",
    createdAt: "2026-08-01T00:00:00.000Z",
  },
];
keepBase.budget.dailyLimit = 100_000;
const keepSpent = addExpense(
  keepBase,
  {
    amount: 300_000,
    category: "food",
    note: "over",
    date: "2026-08-01",
    createdAt: keepNow.toISOString(),
  },
  keepNow,
).data;
const keepOn = {
  ...keepSpent,
  revenue: { ...keepSpent.revenue, paydayKeep: 200_000 },
};
const keepSnap = survivalSnapshot(keepOn.revenue, keepOn.expenses, keepNow);
const keepLimit = recalculateHardLimit(
  1_000_000,
  "2026-08-10",
  keepOn.revenue,
  keepOn.expenses,
  keepNow,
);
const keepRecover = recoveryDays(300_000, 1, keepLimit);
const noKeepRecover = recoveryDays(300_000, 1, 100_000);

// Cycle-path gate: hard dailyLimit forces leftover 0 during recovery even
// though spending is still under the even-split plan (2M pot / 10 days = 200k/day).
function cycleData(): AppData {
  const base = cycle("recover");
  base.revenue.entries = [
    {
      id: "rev1",
      amount: 2_000_000,
      receivedOn: "2026-08-01",
      createdAt: "2026-08-01T00:00:00.000Z",
    },
  ];
  base.budget.dailyLimit = 100_000;
  return base;
}
const overButUnderPlan = addExpense(
  cycleData(),
  {
    amount: 150_000,
    category: "food",
    note: "over the limit, under the plan",
    date: "2026-08-01",
    createdAt: now.toISOString(),
  },
  now,
).data;
const day1Survival = survivalSnapshot(
  overButUnderPlan.revenue,
  overButUnderPlan.expenses,
  new Date("2026-08-01T12:00:00.000Z"),
);
const day1Confident = confidentSpendBuffer(
  day1Survival,
  overButUnderPlan.expenses,
  overButUnderPlan.budget.dailyLimit,
  new Date("2026-08-01T12:00:00.000Z"),
);
const day2Survival = survivalSnapshot(
  overButUnderPlan.revenue,
  overButUnderPlan.expenses,
  new Date("2026-08-02T12:00:00.000Z"),
);
const day2Confident = confidentSpendBuffer(
  day2Survival,
  overButUnderPlan.expenses,
  overButUnderPlan.budget.dailyLimit,
  new Date("2026-08-02T12:00:00.000Z"),
);

const checks: Array<[string, boolean]> = [
  ["recover keeps the cycle daily limit", recover.data.budget.dailyLimit === 10_000],
  ["recover needs 2 zero days", recoverDays === 2],
  ["window recover needs 2 idle days", windowRecover === 2],
  ["overspent foresee day 1 is the running average", Math.round(overWindow[0]!.averageDaily) === 83_333],
  ["overspent foresee day 1 spans the window", overWindow[0]!.averagedOver === 3],
  ["overspent foresee day 1 is over the limit", overWindow[0]!.underLimit === false],
  ["overspent foresee leftover waits out the deficit", overWindow[0]!.leftover === 0 && overWindow[1]!.leftover === 0],
  ["idle days that match the warning go under the limit", overWindow[2]!.underLimit === true],
  ["recovered leftover starts after the deficit", overWindow[3]!.leftover === 50_000],
  ["plan over limit: no leftover while recovery is ongoing", planOverLimit[0]!.leftover === 0],
  ["plan over limit: leftover stacks once recovery is over", planOverLimit[1]!.leftover === 250_000],
  ["quiet window still spreads today's overspend", todayOnly[0]!.averageDaily === 250_000],
  ["quiet window day 1 is today-only span", todayOnly[0]!.averagedOver === 1],
  ["recalculate lowers the daily limit", recalculate.data.budget.dailyLimit === 7_000],
  ["under-limit spend does not lower", under.data.budget.dailyLimit === 10_000],
  ["recover mode helper is a no-op", noOp.budget.dailyLimit === 10_000],
  ["self-tax on overspend is 10%", recover.data.selfTax.accrued === 3_000],
  ["payday keep holds 200k out of remaining", keepSnap.remaining === 500_000],
  ["payday keep lowers the daily limit", keepLimit === 50_000],
  ["without keep, 300k needs 2 zero days", noKeepRecover === 2],
  ["with 200k keep, recovery stretches to 5 days", keepRecover === 5],

  // spendBuffer: leftover stays 0 during recovery
  [
    "spendBuffer: no leftover while average exceeds dailyLimit",
    spendBuffer(250_000, 100_000, 2, undefined, 100_000).amount === 0,
  ],
  [
    "spendBuffer: leftover appears once average is at or under dailyLimit",
    spendBuffer(350_000, 100_000, 4, undefined, 100_000).amount === 50_000,
  ],
  [
    "spendBuffer: leftover 0 during multi-day overspend recovery",
    spendBuffer(300_000, 100_000, 3, undefined, 100_000).amount === 0,
  ],
  [
    "spendBuffer: no dailyLimit means no recovery gate",
    spendBuffer(150_000, 100_000, 2).amount === 50_000,
  ],
  [
    "cycle: over the hard limit but under the plan accumulates no leftover",
    day1Confident?.amount === 0,
  ],
  [
    "cycle: leftover returns once recovery days are over",
    typeof day2Confident?.amount === "number" && day2Confident.amount > 0,
  ],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, {
      recoverLimit: recover.data.budget.dailyLimit,
      recalculateLimit: recalculate.data.budget.dailyLimit,
      underLimit: under.data.budget.dailyLimit,
      recoverDays,
      tax: recover.data.selfTax.accrued,
    });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ overspend mode checks passed");
