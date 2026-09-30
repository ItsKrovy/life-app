/**
 * Run: npx tsx src/modules/spend/lib/archive.test.ts
 */
import { format, startOfDay } from "date-fns";
import {
  createDefaultAppData,
  type AppData,
  type Expense,
  type Loan,
  type Wish,
} from "../types";
import {
  applyNewBalance,
  cycleStartPreview,
  describeArchiveImpact,
  expensesForSavingsSync,
  willArchiveOnNewBalance,
} from "./archive";
import { normalizeAppData } from "./appData";
import { latestRevenue } from "./revenue";
import { spendableAmount } from "./savings";
import { isSavingsExpense, isSelfTaxExpense } from "../types";
import { spendingExpenses, totalOnDate } from "./stats";

const now = new Date("2026-08-19T12:00:00.000Z");
const today = format(startOfDay(now), "yyyy-MM-dd");

function expense(
  partial: Partial<Expense> & Pick<Expense, "id" | "amount">,
): Expense {
  return {
    category: "food",
    note: "lunch",
    date: "2026-08-10",
    createdAt: "2026-08-10T12:00:00.000Z",
    ...partial,
  };
}

function baseWithCycle(): AppData {
  return {
    ...createDefaultAppData(),
    expenses: [
      expense({ id: "e1", amount: 20_000 }),
      expense({
        id: "sav1",
        amount: 300_000,
        category: "savings",
        kind: "savings",
        note: "Send to savings (15%)",
        date: "2026-08-01",
        revenueEntryId: "rev-old",
      }),
    ],
    revenue: {
      payday: 22,
      entries: [
        {
          id: "rev-old",
          amount: 2_000_000,
          receivedOn: "2026-08-01",
          createdAt: "2026-08-01T12:00:00.000Z",
        },
      ],
      endDate: "2026-08-22",
      spendFrom: "2026-08-01",
      setupMode: "balance",
      saveThisMonth: true,
      savePercent: 15,
    },
    selfTax: { accrued: 3_000, rate: 15 },
    loans: [
      {
        id: "loan-pending",
        amount: 100_000,
        dueDate: "2026-08-25",
        note: "Car",
        createdAt: "2026-08-01T00:00:00.000Z",
      },
      {
        id: "loan-paid",
        amount: 50_000,
        dueDate: "2026-07-10",
        note: "Old",
        createdAt: "2026-07-01T00:00:00.000Z",
        paidAt: "2026-07-10T00:00:00.000Z",
      },
    ] satisfies Loan[],
    wishes: [
      {
        id: "wish-monitor",
        name: "2nd monitor",
        amount: 400_000,
        createdAt: "2026-08-01T00:00:00.000Z",
      },
    ] satisfies Wish[],
    budget: {
      dailyLimit: 80_000,
      updatedAt: "2026-08-01T00:00:00.000Z",
    },
  };
}

const fresh = createDefaultAppData();
const cycle = baseWithCycle();
const next = applyNewBalance(cycle, {
  amount: 2_400_000,
  endDate: "2026-09-22",
  saveThisMonth: true,
  now,
});
const paid = applyNewBalance(cycle, {
  amount: 2_400_000,
  endDate: "2026-09-22",
  saveThisMonth: true,
  paySelfTax: true,
  loan: { amount: 80_000, dueDate: "2026-09-10", note: "Bank" },
  now,
});
const previewBoth = cycleStartPreview(2_400_000, cycle, {
  sentSavings: true,
  sentSelfTax: true,
});
const previewNeither = cycleStartPreview(2_400_000, cycle, {
  sentSavings: false,
  sentSelfTax: false,
});
const impact = describeArchiveImpact(cycle);
const firstSetup = applyNewBalance(fresh, {
  amount: 1_000_000,
  endDate: "2026-09-01",
  saveThisMonth: false,
  now,
});
const trackingOff = applyNewBalance(
  { ...cycle, settings: { ...cycle.settings, trackingEnabled: false } },
  {
    amount: 2_400_000,
    endDate: "2026-09-22",
    saveThisMonth: false,
    now,
  },
);
const paidSelfTax = paid.expenses.find(isSelfTaxExpense);

const sameDayStart = {
  ...cycle,
  revenue: {
    ...cycle.revenue,
    entries: [
      {
        id: "rev-today",
        amount: 2_000_000,
        receivedOn: today,
        createdAt: now.toISOString(),
      },
    ],
  },
  expenses: [
    expense({ id: "e-today", amount: 10_000, date: today }),
    expense({
      id: "sav-today",
      amount: 300_000,
      category: "savings",
      kind: "savings",
      date: today,
      revenueEntryId: "rev-today",
    }),
  ],
};
const sameDayNext = applyNewBalance(sameDayStart, {
  amount: 2_400_000,
  endDate: "2026-09-22",
  saveThisMonth: true,
  now,
});
const sameDaySavings = sameDayNext.expenses.find(isSavingsExpense);

const laterDayNext = applyNewBalance(cycle, {
  amount: 2_400_000,
  endDate: "2026-09-22",
  saveThisMonth: true,
  now,
});
const laterSavings = laterDayNext.expenses.find(isSavingsExpense);
const synced = expensesForSavingsSync(laterDayNext);
const normalizedLegacy = normalizeAppData({
  version: 1,
  expenses: [],
  budget: { dailyLimit: 0, updatedAt: now.toISOString() },
  settings: { currency: "MNT" },
  revenue: { payday: 22, entries: [] },
});

const checks = [
  ["first setup does not archive", firstSetup.archives.length === 0],
  [
    "first setup does not confirm-archive",
    willArchiveOnNewBalance(fresh) === false,
  ],
  ["existing cycle will archive", willArchiveOnNewBalance(cycle) === true],
  ["impact counts expenses", impact.expenseCount === 2],
  ["impact counts pending loans only", impact.pendingLoanCount === 1],
  ["impact counts self-tax", impact.selfTaxAccrued === 3_000],
  ["impact keeps wish count", impact.wishCount === 1],
  ["creates one archive", next.archives.length === 1],
  ["archive keeps past expenses", next.archives[0]!.expenses.length === 2],
  [
    "archive keeps pending loan",
    next.archives[0]!.loans.map((l) => l.id).join() === "loan-pending",
  ],
  [
    "live expenses are only the new savings row",
    next.expenses.length === 1 && isSavingsExpense(next.expenses[0]!),
  ],
  ["daily spend today is 0", totalOnDate(next.expenses, now) === 0],
  ["spendFrom is today", next.revenue.spendFrom === today],
  [
    "only the new balance entry is live",
    next.revenue.entries.length === 1 &&
      latestRevenue(next.revenue)?.amount === 2_400_000,
  ],
  ["pending loans deleted", next.loans.every((l) => l.id !== "loan-pending")],
  ["paid loans kept", next.loans.some((l) => l.id === "loan-paid")],
  [
    "wishlist items kept",
    next.wishes.some((w) => w.id === "wish-monitor" && !w.boughtAt),
  ],
  ["self-tax accrued kept when not sent", next.selfTax.accrued === 3_000],
  ["self-tax accrued clears when sent", paid.selfTax.accrued === 0],
  ["self-tax rate is 15%", next.selfTax.rate === 15],
  [
    "preview savings is 10% of entered",
    previewBoth.savingsAmount === 240_000,
  ],
  [
    "preview uses 10% with no floor",
    cycleStartPreview(1_200_000, cycle, {
      sentSavings: true,
      sentSelfTax: false,
    }).savingsAmount === 120_000,
  ],
  ["new cycle does not store a savings floor", next.revenue.saveMinAmount == null],
  [
    "cycle logs 10% not a flat amount",
    applyNewBalance(fresh, {
      amount: 1_200_000,
      endDate: "2026-09-01",
      saveThisMonth: true,
      now,
    }).expenses[0]?.amount === 120_000,
  ],
  ["preview self-tax uses accrued", previewBoth.selfTaxAmount === 3_000],
  // 2,400,000 − 240,000 savings − 3,000 self-tax.
  ["preview final deducts both", previewBoth.finalBalance === 2_157_000],
  [
    "preview neither leaves full amount",
    previewNeither.finalBalance === 2_400_000,
  ],
  [
    "paid cycle deducts self-tax from spendable",
    spendableAmount(2_400_000, paid.revenue) === 2_157_000,
  ],
  [
    "unpaid cycle does not deduct self-tax",
    spendableAmount(2_400_000, next.revenue) === 2_160_000,
  ],
  [
    "cycle-start self-tax is not daily spend",
    spendingExpenses(paid.expenses).length === 0,
  ],
  [
    "paid cycle logs self-tax transfer",
    Boolean(
      paidSelfTax && paidSelfTax.amount === 3_000 && paidSelfTax.revenueEntryId,
    ),
  ],
  [
    "paid cycle adds the new loan",
    paid.loans.some(
      (l) => l.note === "Bank" && l.amount === 80_000 && !l.paidAt,
    ),
  ],
  ["new-day savings gets a new id", laterSavings?.id !== "sav1"],
  [
    "archived savings id still exists for sync",
    synced.some((e) => e.id === "sav1"),
  ],
  [
    "new savings also in sync set",
    Boolean(laterSavings && synced.some((e) => e.id === laterSavings.id)),
  ],
  ["same-day correction reuses savings id", sameDaySavings?.id === "sav-today"],
  [
    "same-day correction updates savings amount",
    sameDaySavings?.amount === 240_000,
  ],
  [
    "legacy documents get empty archives",
    Array.isArray(normalizedLegacy.archives) &&
      normalizedLegacy.archives.length === 0,
  ],
  [
    "new cycle turns tracking on",
    trackingOff.settings.trackingEnabled === true,
  ],
  [
    "stored self-tax rate becomes 15%",
    normalizeAppData({ selfTax: { accrued: 100, rate: 10 } }).selfTax.rate ===
      15,
  ],
  [
    "legacy docs default tracking on",
    normalizedLegacy.settings.trackingEnabled === true,
  ],
  ["new daily limit ignores archived spend", next.budget.dailyLimit > 0],
  [
    "new cycle carries payday keep",
    applyNewBalance(
      { ...cycle, revenue: { ...cycle.revenue, paydayKeep: 200_000 } },
      { amount: 2_400_000, endDate: "2026-09-22", saveThisMonth: true, now },
    ).revenue.paydayKeep === 200_000,
  ],
  [
    "normalize stores payday keep",
    normalizeAppData({
      revenue: { payday: 22, entries: [], paydayKeep: 200_000.4 },
    }).revenue.paydayKeep === 200_000,
  ],
] as const;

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
console.log("\n✅ Archive-on-new-balance checks passed");
