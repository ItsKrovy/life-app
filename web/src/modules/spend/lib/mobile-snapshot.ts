import { billAmount, unpaidSchedules } from "@/modules/subscriptions/lib/calc";
import { servicePeriod } from "@/modules/subscriptions/lib/period";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import { endOfMonth, format, startOfMonth } from "date-fns";
import {
  dailyInterest,
} from "@/modules/savings/lib/calc";
import { calculateMonthlyAccrual } from "@/modules/savings/lib/interest-accrual";
import type { PlannerSettings } from "@/modules/savings/lib/defaults";
import { activeLoans, adviseLoan, soonestLoan } from "./loans";
import { survivalWithBillHold } from "./bill-hold";
import { type SurvivalSnapshot } from "./revenue";
import { resolveSelfTax } from "./selfTax";
import {
  biggestExpense,
  categoryBreakdown,
  confidentSpendBuffer,
  billFundingWindow,
  currentStreak,
  dailyAverage,
  dailySeries,
  daysTracked,
  foreseeThroughEnd,
  foreseeSpendWindow,
  lastMonthTotal,
  monthOverMonthChange,
  projectedMonthSpend,
  thisMonthTotal,
  thisWeekTotal,
  totalOnDate,
  trackingPace,
  unusedDaysCoverToday,
  liveWindowExpenses,
  type PaceSnapshot,
  type SpendBuffer,
} from "./stats";
import {
  activeWishes,
  adviseWish,
  pickWishToTrack,
  wishesArePaused,
} from "./wishes";
import { serializeActionLogForMobile, type ActionLogDoc } from "./action-log";
import {
  CATEGORIES,
  DEFAULT_PAYDAY,
  getCategory,
  isTrackingEnabled,
  type AppData,
  type Expense,
} from "../types";

function isoDay(d: Date | null | undefined): string | null {
  return d ? format(d, "yyyy-MM-dd") : null;
}

function serializeSurvival(survival: SurvivalSnapshot) {
  return {
    status: survival.status,
    payday: survival.payday,
    setupMode: survival.setupMode ?? null,
    entry: survival.entry,
    cycleStart: isoDay(survival.cycleStart),
    endDate: isoDay(survival.endDate),
    nextPayday: isoDay(survival.nextPayday),
    cycleDays: survival.cycleDays,
    daysLeft: survival.daysLeft,
    balance: survival.balance,
    revenue: survival.revenue,
    spentThisCycle: survival.spentThisCycle,
    remaining: survival.remaining,
    dailySurvival: survival.dailySurvival,
    baselineDaily: survival.baselineDaily,
    awaitingBalance: survival.awaitingBalance,
    awaitingRevenue: survival.awaitingRevenue,
    saveThisMonth: survival.saveThisMonth,
    savePercent: survival.savePercent,
    savingsReserved: survival.savingsReserved,
    spendable: survival.spendable,
    paydayKeep: survival.paydayKeep,
  };
}

function serializePace(pace: PaceSnapshot) {
  return {
    start: isoDay(pace.start),
    end: isoDay(pace.end),
    days: pace.days,
    total: pace.total,
    average: pace.average,
    allowed: pace.allowed,
    overBudget: pace.overBudget,
  };
}

function serializeBuffer(buffer: SpendBuffer | null) {
  if (!buffer) return null;
  return {
    amount: buffer.amount,
    expected: buffer.expected,
    spent: buffer.spent,
    daysElapsed: buffer.daysElapsed,
    dailyPlan: buffer.dailyPlan,
  };
}

function latestExpense(expenses: Expense[]): Expense | null {
  if (expenses.length === 0) return null;
  return expenses.reduce((newest, row) =>
    row.createdAt > newest.createdAt ? row : newest,
  );
}

export function buildSpendView(
  data: AppData,
  now = new Date(),
  subscriptions?: SubscriptionsData,
) {
  const expenses = data.expenses;
  const budget = data.budget;
  const settings = data.settings;
  const currency = settings.currency || "MNT";
  const survival = survivalWithBillHold(
    data.revenue ?? { payday: DEFAULT_PAYDAY, entries: [] },
    expenses,
    now,
    subscriptions,
  );
  const dailyLimit =
    budget && budget.dailyLimit > 0
      ? budget.dailyLimit
      : survival.status === "active" && survival.baselineDaily > 0
        ? Math.round(survival.baselineDaily)
        : 0;
  const hasHardLimit = dailyLimit > 0;
  const muteWarnings = survival.awaitingBalance;
  const needsSetup = !hasHardLimit && survival.status !== "active";
  const effectiveSoftCap =
    survival.status === "active" && survival.dailySurvival > 0
      ? hasHardLimit
        ? Math.min(dailyLimit, Math.max(0, survival.dailySurvival))
        : Math.max(0, survival.dailySurvival)
      : dailyLimit;

  const windowExpenses = liveWindowExpenses(expenses, data.revenue);
  const todayTotal = totalOnDate(windowExpenses, now);
  const pace = trackingPace(windowExpenses, dailyLimit, now);
  const weekTotal = thisWeekTotal(expenses, now);
  const monthTotal = thisMonthTotal(expenses, now);
  const series = dailySeries(expenses, 14, now).map((row) => ({
    ...row,
    limit: dailyLimit,
  }));
  const breakdown = categoryBreakdown(
    expenses,
    startOfMonth(now),
    endOfMonth(now),
  ).map((row) => {
    const category = getCategory(row.category);
    return {
      category: row.category,
      total: row.total,
      label: category.label,
      emoji: category.emoji,
      color: category.color,
    };
  });
  const daysInMonth = endOfMonth(now).getDate();
  const monthlyCap =
    survival.status === "active" && survival.spendable > 0
      ? survival.spendable
      : (budget?.monthlyLimit ?? (hasHardLimit ? dailyLimit * daysInMonth : 0));

  const buffer = confidentSpendBuffer(survival, expenses, dailyLimit, now);
  const canSpend = buffer?.amount ?? 0;
  const bills =
    subscriptions
      ? billAdvice(
          subscriptions,
          muteWarnings || !buffer ? null : canSpend,
          format(now, "yyyy-MM-dd"),
          currency,
          buffer?.dailyPlan,
          billFundingWindow(survival, buffer, now),
          survival.status === "active" && survival.cycleStart && survival.endDate
            ? { startDate: isoDay(survival.cycleStart)!, endDate: isoDay(survival.endDate)! }
            : null,
        )
      : undefined;
  const discretionary = bills
    ? (bills.spendableAfterBills ?? undefined)
    : muteWarnings || !buffer ? undefined : canSpend;
  const selfTax = resolveSelfTax(data.selfTax);
  const pendingLoans = activeLoans(data.loans);
  const nextLoan = soonestLoan(pendingLoans);
  const pendingWishes = activeWishes(data.wishes);
  const nextWish = nextLoan
    ? null
    : pickWishToTrack(pendingWishes, discretionary);
  const leftoverAdvice = nextWish
    ? adviseWish(nextWish, {
        leftover: discretionary,
        dailyPlan:
          buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : undefined,
      })
    : null;
  const todayCovered = unusedDaysCoverToday(
    todayTotal,
    dailyLimit,
    buffer,
    pace,
  );
  const todayLeft = hasHardLimit ? dailyLimit - todayTotal : null;
  const loanDailyPace =
    survival.status === "active" && survival.dailySurvival > 0
      ? survival.dailySurvival
      : hasHardLimit
        ? dailyLimit
        : undefined;

  return {
    billAdvice: bills,
    currency,
    dailyLimit,
    trackingEnabled: isTrackingEnabled(data.settings),
    hasHardLimit,
    effectiveSoftCap,
    monthlyCap,
    muteWarnings,
    needsSetup,
    todayTotal,
    weekTotal,
    monthTotal,
    lastMonthTotal: lastMonthTotal(expenses, now),
    monthOverMonthChange: monthOverMonthChange(expenses, now),
    projectedMonthSpend: projectedMonthSpend(expenses, now),
    dailyAverage30: dailyAverage(expenses, { lastDays: 30 }, now),
    daysTracked: daysTracked(expenses),
    streak: currentStreak(expenses, now),
    canSpend: muteWarnings || !buffer ? null : canSpend,
    todayCovered,
    todayLeft,
    leftover: muteWarnings ? null : serializeBuffer(buffer),
    pace: serializePace(pace),
    survival: serializeSurvival(survival),
    selfTax,
    missingAmounts: data.missingAmounts ?? 0,
    categoryBreakdown: breakdown,
    dailySeries: series,
    biggestExpenseThisMonth: biggestExpense(expenses, now),
    latestExpense: latestExpense(expenses),
    loans: {
      all: data.loans ?? [],
      pending: pendingLoans,
      next: nextLoan,
      pausedWishes: wishesArePaused(data.loans),
      advice: pendingLoans.map((loan) => {
        const advice = adviseLoan(loan, now, {
          dailyPace: loanDailyPace,
          leftover: discretionary,
        });
        return {
          id: loan.id,
          amount: loan.amount,
          dueDate: loan.dueDate,
          note: loan.note,
          daysUntil: advice.daysUntil,
          daysLeft: advice.daysLeft,
          dailySetAside: advice.dailySetAside,
          suggestedDaily: advice.suggestedDaily,
          leftoverCovers: advice.leftoverCovers,
          leftover: advice.leftover,
          urgency: advice.urgency,
          tone: advice.tone,
        };
      }),
    },
    wishes: {
      all: data.wishes ?? [],
      pending: pendingWishes,
      next: nextWish,
      paused: wishesArePaused(data.loans),
      advice: leftoverAdvice
        ? {
            id: leftoverAdvice.wish.id,
            name: leftoverAdvice.wish.name,
            amount: leftoverAdvice.wish.amount,
            leftover: leftoverAdvice.leftover,
            leftoverCovers: leftoverAdvice.leftoverCovers,
            stillNeeded: leftoverAdvice.stillNeeded,
            dailyPlan: leftoverAdvice.dailyPlan,
            daysToCover: leftoverAdvice.daysToCover,
          }
        : null,
    },
    categories: CATEGORIES,
    foresee:
      survival.status === "active" && survival.daysLeft > 0
        ? foreseeThroughEnd({
            todaySpend: todayTotal,
            dailyLimit,
            remaining: survival.remaining,
            daysLeft: survival.daysLeft,
            leftoverToday: muteWarnings || !buffer ? 0 : canSpend,
            dailyPlan: buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : 0,
            today: now,
            ...foreseeSpendWindow(buffer, pace, todayTotal),
          })
        : [],
  };
}

export function buildSavingsSnapshot(
  settings: PlannerSettings | null | undefined,
  now = new Date(),
) {
  if (!settings) return null;
  const compound = settings.monthlyRate > 0;
  const effectiveRate = compound
    ? settings.effectiveAnnualRate
    : settings.assumeBonus
      ? settings.annualRate
      : settings.baseRate;
  const today = format(now, "yyyy-MM-dd");
  const accrual = calculateMonthlyAccrual(settings, today.slice(0, 7), today);
  // Daily display matches TDBM: principal × nominal annual / 365.
  // Monthly credit still uses the published 1.06% compound rate.
  const daily = dailyInterest(
    settings.balance,
    compound ? settings.annualRate : effectiveRate,
  );
  return {
    balance: settings.balance,
    birthday: settings.birthday,
    annualRate: settings.annualRate,
    monthlyRate: settings.monthlyRate,
    baseRate: settings.baseRate,
    assumeBonus: settings.assumeBonus,
    effectiveRate,
    effectiveAnnualRate: settings.effectiveAnnualRate,
    openingChannel: settings.openingChannel,
    taxRate: settings.taxRate,
    inflationRate: settings.inflationRate,
    monthlyContribution: settings.monthlyContribution,
    contributionStartDate: settings.contributionStartDate,
    contributionEndDate: settings.contributionEndDate,
    termMonths: settings.termMonths,
    termStartDate: settings.termStartDate,
    productId: settings.productId,
    productName: settings.productName,
    accountNumber: settings.accountNumber,
    targetRetirementAge: settings.targetRetirementAge,
    totalInterestEarned: settings.totalInterestEarned,
    withInflation: settings.withInflation,
    dailyInterest: daily,
    monthlyGrossInterest: accrual.grossAccrued ?? 0,
    monthlyNetInterest: accrual.netAccrued ?? 0,
    accruedThrough: accrual.throughDate,
    accrualComplete: accrual.complete,
    accrualUnknownReason: accrual.unknownReason,
    estimatedInterestTax: accrual.estimatedTax,
    projectedMonthEndInterest: accrual.projectedNet,
    interestCredited: accrual.creditedNet,
    depositHistory: settings.depositHistory,
    foreseeScenarios: settings.foreseeScenarios,
  };
}

export type MobileSnapshot = ReturnType<typeof buildMobileSnapshot>;

export function buildMobileSnapshot(input: {
  spend: AppData;
  savings?: PlannerSettings | null;
  now?: Date;
  generatedAt?: Date;
  addedExpenses?: Expense[];
  actionLog?: ActionLogDoc | null;
  subscriptions?: SubscriptionsData;
}) {
  const now = input.now ?? new Date();
  const view = buildSpendView(input.spend, now, input.subscriptions);
  const added =
    input.addedExpenses && input.addedExpenses.length > 0
      ? input.addedExpenses
      : view.latestExpense
        ? [view.latestExpense]
        : [];
  return {
    ok: true as const,
    version: 1,
    generatedAt: (input.generatedAt ?? now).toISOString(),
    currency: view.currency,
    bills: input.subscriptions
      ? {
          updatedAt: input.subscriptions.updatedAt,
          fxStatus: input.subscriptions.fxStatus,
          unavailableBillIds: input.subscriptions.bills
            .filter((b) => !b.paused && !Number.isFinite(billAmount(b)))
            .map((b) => b.id),
          items: unpaidSchedules(input.subscriptions)
            .filter((b) => !b.paused && Number.isFinite(billAmount(b)))
            .map((bill) => {
              const { id, name, nextDue, frequency, anchorDay, coverFromLeftoverDue } = bill;
              const period = servicePeriod(bill);
              return {
                id,
                name,
                amount: billAmount(bill),
                originalAmount: bill.amount,
                originalCurrency: bill.currency ?? "MNT",
                conversion: bill.conversion,
                nextDue,
                frequency,
                anchorDay,
                coverFromLeftoverDue,
                ...(period ? { periodStart: period.start, periodEnd: period.end } : {}),
              };
            }),
        }
      : undefined,
    spend: {
      updatedAt: input.spend.updatedAt,
      ...view,
      budget: input.spend.budget,
      settings: input.spend.settings,
      revenue: input.spend.revenue,
      expenses: input.spend.expenses,
      seenSmsKeys: input.spend.seenSmsKeys ?? [],
      archives: (input.spend.archives ?? []).map((archive) => ({
        id: archive.id,
        archivedAt: archive.archivedAt,
        expenseCount: archive.expenses.length,
        loanCount: archive.loans.length,
      })),
    },
    savings: buildSavingsSnapshot(input.savings, now),
    addedExpenses: added,
    actionLog: serializeActionLogForMobile(
      input.actionLog ?? { version: 1, updatedAt: "", entries: [] },
      input.spend,
    ),
  };
}

/**
 * Pusher caps an event body at 10KB (10240 bytes) — a 413 turns the trigger
 * into a silent failure. Android treats `expense-added` as a fast kick: it
 * shows the new-expense notification and runs a full GET ~2.5s later
 * (`scheduleReconcile`), so the event only needs the delta + notification
 * numbers, not the whole dashboard. Trim every unbounded array/object here
 * so the payload stays well under the limit no matter how the hub grows.
 */
/**
 * Compact `expense-added` event body. Pusher caps an event at 10KB (10240
 * bytes) — a 413 is a silent failure, which is exactly what used to happen
 * with the full dashboard snapshot. Android treats this event as a fast kick:
 * it posts the new-expense notification and runs a full GET ~2.5s later
 * (`scheduleReconcile`) that restores the complete view, so the event only
 * needs the numbers the notification + Home render instantly. Everything else
 * defaults on the client until that GET lands.
 */
const PUSHER_MAX_ADDED = 5;

export function buildRealtimePayload(
  snapshot: MobileSnapshot,
  addedExpenses?: Expense[],
) {
  const added = (addedExpenses ?? snapshot.addedExpenses).slice(
    0,
    PUSHER_MAX_ADDED,
  );
  const s = snapshot.spend;
  const savings = snapshot.savings;
  return {
    ok: true as const,
    version: snapshot.version,
    generatedAt: snapshot.generatedAt,
    currency: snapshot.currency,
    addedExpenses: added,
    latestExpense: s.latestExpense,
    spend: {
      updatedAt: s.updatedAt,
      billAdvice: s.billAdvice,
      todayTotal: s.todayTotal,
      weekTotal: s.weekTotal,
      monthTotal: s.monthTotal,
      todayCovered: s.todayCovered,
      hasHardLimit: s.hasHardLimit,
      dailyLimit: s.dailyLimit,
      effectiveSoftCap: s.effectiveSoftCap,
      monthlyCap: s.monthlyCap,
      muteWarnings: s.muteWarnings,
      needsSetup: s.needsSetup,
      canSpend: s.canSpend,
      todayLeft: s.todayLeft,
      leftover: s.leftover,
      pace: s.pace,
      selfTax: s.selfTax,
      missingAmounts: s.missingAmounts,
      survival: s.survival,
      budget: s.budget,
      settings: s.settings,
      revenue: { ...s.revenue, entries: [] },
      categoryBreakdown: [],
      dailySeries: [],
      foresee: [],
      loans: { all: [], pending: [], next: null, advice: [] },
      wishes: { all: [], pending: [], next: null, advice: null },
      expenses: added,
      seenSmsKeys: [],
      archives: [],
    },
    savings: savings
      ? {
          balance: savings.balance,
          annualRate: savings.annualRate,
          baseRate: savings.baseRate,
          effectiveRate: savings.effectiveRate,
          taxRate: savings.taxRate,
          assumeBonus: savings.assumeBonus,
          termMonths: savings.termMonths,
          productId: savings.productId,
          productName: savings.productName,
          dailyInterest: savings.dailyInterest,
          monthlyNetInterest: savings.monthlyNetInterest,
          depositHistory: [],
        }
      : null,
  };
}
