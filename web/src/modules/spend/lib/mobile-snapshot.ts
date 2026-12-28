import { betSummary } from './bets';
import { billAmount, hourlyForecasts, unpaidSchedules } from "@/modules/subscriptions/lib/calc";
import { servicePeriod } from "@/modules/subscriptions/lib/period";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import { endOfMonth, format, startOfMonth } from "date-fns";
import {
  dailyInterest,
} from "@/modules/savings/lib/calc";
import { targetDateAtAge } from "@/modules/savings/lib/calendar-countdown";
import { calculateMonthlyAccrual } from "@/modules/savings/lib/interest-accrual";
import type { PlannerSettings } from "@/modules/savings/lib/defaults";
import { latestSavingsPlan, savingsAccountBalance, savingsPlanRetirementDeadline, savingsPlanRetirementImpact } from "@/modules/savings/lib/goals";
import { activeLoans, adviseLoan, loanCycle, loanRemaining, sortByDueDate, summarizeLoans } from "./loans";
import { survivalWithBillHold } from "./bill-hold";
import { afterPauseSavings, pauseSavingsBillAdvice, pendingPauseSavings } from "./pause-savings";
import { buildBalanceComparison } from "./balance-comparison";
import { lifetimeExpenses } from "./archive";
import { transactionRows } from "./bank-ledger";
import { receiptWindow } from "./bank-switch";
import { currentDailyLimit, latestRevenue, type SurvivalSnapshot } from "./revenue";
import {
  biggestExpense,
  categoryBreakdown,
  confidentSpendBuffer,
  spendingPlanDaily,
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
  recoverySnapshot,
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
  getCategories,
  getCategory,
  isTrackingEnabled,
  isRecoveryIncome,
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
    usage: survival.usage,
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
    cashDeficit: buffer.cashDeficit,
  };
}

function latestExpense(expenses: Expense[]): Expense | null {
  const outgoing = expenses.filter((expense) => !isRecoveryIncome(expense));
  if (outgoing.length === 0) return null;
  return outgoing.reduce((newest, row) =>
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
  const survival = survivalWithBillHold(data, now, subscriptions);
  const dailyLimit = currentDailyLimit(survival, budget?.dailyLimit, currency);
  const hasHardLimit = survival.status === "active" || dailyLimit > 0;
  const muteWarnings = survival.awaitingBalance;
  const needsSetup = !hasHardLimit && !muteWarnings;
  const effectiveSoftCap =
    survival.status === "active" && survival.dailySurvival > 0
      ? hasHardLimit
        ? Math.min(dailyLimit, Math.max(0, survival.dailySurvival))
        : Math.max(0, survival.dailySurvival)
      : dailyLimit;

  const windowExpenses = liveWindowExpenses(expenses, data.revenue, survival.budgetReset, data.bankTransactions);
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
    const category = getCategory(row.category, data.settings);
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

  const dailyPlan = spendingPlanDaily(survival, dailyLimit);
  const buffer = confidentSpendBuffer(survival, expenses, dailyPlan, now);
  const canSpend = buffer?.amount ?? 0;
  const pauseSavingsAmount = pendingPauseSavings(data)?.amount ?? 0;
  const bills =
    subscriptions
      ? pauseSavingsBillAdvice(billAdvice(
          subscriptions,
          muteWarnings || !buffer ? null : canSpend,
          format(now, "yyyy-MM-dd"),
          currency,
          buffer?.dailyPlan,
          billFundingWindow(survival, buffer, now),
          survival.status === "active" && survival.cycleStart && survival.endDate
            ? { startDate: isoDay(survival.cycleStart)!, endDate: isoDay(survival.endDate)! }
            : null,
        ), pauseSavingsAmount)
      : undefined;
  const discretionary = bills
    ? (bills.spendableAfterBills ?? undefined)
    : muteWarnings || !buffer ? undefined : afterPauseSavings(canSpend, pauseSavingsAmount) ?? undefined;
  const pendingLoans = sortByDueDate(activeLoans(data.loans));
  const nextLoan = pendingLoans[0] ?? null;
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
    betting: betSummary(data),
    billAdvice: bills,
    pauseSavingsAmount,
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
    canSpend: muteWarnings || !buffer ? null : afterPauseSavings(canSpend, pauseSavingsAmount),
    todayCovered,
    todayLeft,
    recoveryDays: survival.status === "active" && dailyLimit > 0
      ? recoverySnapshot(pace, buffer, dailyPlan).recoveryDays : null,
    leftover: muteWarnings ? null : serializeBuffer(buffer),
    pace: serializePace(pace),
    survival: serializeSurvival(survival),
    balanceComparison: buildBalanceComparison(data, now),
    transactions: transactionRows(lifetimeExpenses(data), data.bankTransactions ?? [], data.incomeBetFlags, data.bankCategoryLabels),
    missingAmounts: data.missingAmounts ?? 0,
    categoryBreakdown: breakdown,
    dailySeries: series,
    biggestExpenseThisMonth: biggestExpense(expenses, now),
    latestExpense: latestExpense(expenses),
    loans: {
      all: data.loans ?? [],
      pending: pendingLoans.map(loan => ({ ...loan, amount: loanRemaining(loan) })),
      next: nextLoan ? { ...nextLoan, amount: loanRemaining(nextLoan) } : null,
      overview: summarizeLoans(data.loans ?? [], now, loanCycle(survival, pauseSavingsAmount)),
      pausedWishes: wishesArePaused(data.loans),
      advice: pendingLoans.map((loan) => {
        const advice = adviseLoan(loan, now, {
          dailyPace: loanDailyPace,
          leftover: discretionary,
        });
        return {
          id: loan.id,
          amount: loanRemaining(loan),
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
    categories: getCategories(data.settings).map(({ id, label, emoji, color }) => ({ id, label, emoji, color })),
    foresee:
      survival.status === "active" && survival.daysLeft > 0
        ? foreseeThroughEnd({
            todaySpend: todayTotal,
            dailyLimit: dailyPlan,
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
  includeAccountNumbers?: boolean;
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
  const bankSwitch = input.spend.bankSwitch;
  const recovery = bankSwitch?.status === "pending" && bankSwitch.correction?.receiptMinute
    ? receiptWindow(bankSwitch) : null;
  const savings = buildSavingsSnapshot(input.savings, now);
  const cycle = latestRevenue(input.spend.revenue);
  const goals = input.savings?.goals;
  const retirementTargetDate = savings && targetDateAtAge(savings.birthday, savings.targetRetirementAge);
  const plan = goals && cycle && view.survival.status === "active"
    ? latestSavingsPlan(goals, cycle.id) : undefined;
  const savingsAccounts = (goals?.accounts ?? []).map(account => ({
    id: account.id,
    name: account.name,
    ...(input.includeAccountNumbers && { accountNumber: account.accountNumber }),
    balance: savingsAccountBalance(account, goals?.transactions ?? []),
    targetAmount: account.targetAmount,
    targetDate: account.targetDate,
    archived: account.archived,
  }));
  const added =
    input.addedExpenses && input.addedExpenses.length > 0
      ? input.addedExpenses.filter((expense) => !isRecoveryIncome(expense))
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
          hourlyForecasts: hourlyForecasts(input.subscriptions).map(({ bill, dueAt }) => ({
            id: bill.id, name: bill.name, nextDue: bill.nextDue, estimatedAt: dueAt,
            amount: bill.amount, currency: bill.currency ?? "MNT",
          })),
          items: unpaidSchedules(input.subscriptions)
            .filter((b) => !b.paused && Number.isFinite(billAmount(b)))
            .map((bill) => {
              const { id, name, nextDue, frequency, anchorDay, coverFromLeftoverDue } = bill;
              const period = servicePeriod(bill);
              return {
                id,
                name,
                amount: billAmount(bill),
                baseAmount: !bill.currency || bill.currency === "MNT" ? bill.amount : bill.conversion?.convertedAmount,
                discountedAmount: bill.discount ? billAmount({ ...bill, nextDue: bill.discount.startsOn }) : undefined,
                discount: bill.discount,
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
      bankSwitchCycleId: input.spend.bankSwitch?.status === "pending" ? input.spend.bankSwitch.cycleId :
        view.survival.status === "active" ? latestRevenue(input.spend.revenue)?.id : undefined,
      bankSwitch: bankSwitch && { ...bankSwitch, backups: undefined,
        // Existing Android versions select inbox candidates using these top-level fields.
        ...(recovery && { startedAt: new Date(recovery.start).toISOString(), expiresAt: new Date(recovery.end).toISOString(),
          activatedAt: bankSwitch.startedAt, originalExpiresAt: bankSwitch.expiresAt }),
        transfer: bankSwitch.correction?.transfer ?? bankSwitch.transfer,
        fee: bankSwitch.correction?.fee ?? bankSwitch.fee },
      ...view,
      budget: input.spend.budget,
      settings: { currency: input.spend.settings.currency, trackingEnabled: input.spend.settings.trackingEnabled,
        smsSender: input.spend.settings.smsSender },
      revenue: input.spend.revenue,
      expenses: input.spend.expenses.filter((expense) => !isRecoveryIncome(expense)),
      seenSmsKeys: input.spend.seenSmsKeys ?? [],
      archives: (input.spend.archives ?? []).map((archive) => ({
        id: archive.id,
        archivedAt: archive.archivedAt,
        expenseCount: archive.expenses.length,
        loanCount: archive.loans.length,
      })),
    },
    savings: savings && {
      ...savings,
      goals: goals ? {
        retirementName: goals.retirementName,
        retirementDeadline: retirementTargetDate
          ? { age: savings.targetRetirementAge, targetDate: retirementTargetDate }
          : null,
        accounts: savingsAccounts.filter(account => !account.archived),
        archivedAccounts: savingsAccounts.filter(account => account.archived),
        currentPlan: plan ? {
          id: plan.id,
          startDate: plan.startDate,
          endDate: plan.endDate,
          summary: plan.summary,
          availableCash: plan.availableCash,
          commitments: plan.commitments,
          livingCosts: plan.livingCosts,
          buffer: plan.buffer,
          retirementDeadline: savingsPlanRetirementDeadline(plan),
          retirementImpact: savingsPlanRetirementImpact(plan),
          allocations: plan.allocations.map(row => ({
            ...row, name: plan.accounts.find(account => account.id === row.accountId)?.name ?? "Savings account",
          })),
        } : null,
      } : undefined,
    },
    addedExpenses: added,
    actionLog: serializeActionLogForMobile(
      input.actionLog ?? { version: 1, updatedAt: "", entries: [] },
      input.spend,
    ),
  };
}

/**
 * Compact expense notification payload, kept under Pusher's 10KB limit.
 * Android applies these numbers locally without a storage fetch. Omitted
 * dashboard details refresh on document changes, reconnect, open/resume, or manual refresh.
 */
const PUSHER_MAX_ADDED = 5;

function compactExpense({ financeAllocation: _, ...expense }: Expense) {
  return expense;
}

export function buildRealtimePayload(
  snapshot: MobileSnapshot,
  addedExpenses?: Expense[],
) {
  const added = (addedExpenses ?? snapshot.addedExpenses).slice(
    0,
    PUSHER_MAX_ADDED,
  ).map(compactExpense);
  const s = snapshot.spend;
  // Only the authenticated snapshot needs the cycle's transfer breakdown.
  const { usage: _, ...survival } = s.survival;
  const latest = s.latestExpense ? compactExpense(s.latestExpense) : null;
  const savings = snapshot.savings;
  return {
    ok: true as const,
    version: snapshot.version,
    generatedAt: snapshot.generatedAt,
    currency: snapshot.currency,
    addedExpenses: added,
    latestExpense: latest,
    spend: {
      updatedAt: s.updatedAt,
      billAdvice: s.billAdvice,
      pauseSavingsAmount: s.pauseSavingsAmount,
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
      missingAmounts: s.missingAmounts,
      survival,
      budget: s.budget,
      settings: s.settings,
      // Only the labels needed for this notification; remark rules stay in storage.
      categories: s.categories.filter((category) => [s.latestExpense, ...added].some((expense) => expense?.category === category.id)),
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
