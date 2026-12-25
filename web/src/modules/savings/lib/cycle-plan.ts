import { format, startOfDay, subDays } from "date-fns";
import {
  DEFAULT_PAYDAY,
  getCategories,
  isTrackingEnabled,
  type AppData,
} from "@/modules/spend/types";
import { lifetimeExpenses } from "@/modules/spend/lib/archive";
import { bankBalanceOn } from "@/modules/spend/lib/bank-ledger";
import { survivalWithBillHold } from "@/modules/spend/lib/bill-hold";
import {
  currentDailyLimit,
  daysInclusive,
  lastPaydayOnOrBefore,
  nextSalaryCreditAfter,
  nextWeekdayOnOrAfter,
  survivalSnapshot,
} from "@/modules/spend/lib/revenue";
import { paydayKeep } from "@/modules/spend/lib/savings";
import { limitExpenses } from "@/modules/spend/lib/stats";
import { activeLoans, loanRemaining } from "@/modules/spend/lib/loans";
import {
  billAmount,
  projectedOccurrences,
} from "@/modules/subscriptions/lib/calc";
import { billOriginalAmount } from "@/modules/subscriptions/lib/discount";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { PlannerSettings } from "./defaults";
import { projectSavings, retirementProjectionInput, type ProjectionInput } from "./calc";
import { targetDateAtAge } from "./calendar-countdown";
import {
  RETIREMENT_ACCOUNT_ID,
  isSavingsAmount,
  isSavingsDate,
  latestSavingsPlan,
  savingsAccountBalance,
  savingsMoney,
  savingsPlanBudget,
  validatePlanRequest,
  type SavingsPlanAccount,
  type SavingsPlanDraft,
  type SavingsPlanRequest,
} from "./goals";

function currentWindow(spend: AppData, now: Date) {
  // Apply the payday buffer and upcoming obligations once, in the savings budget.
  const live = survivalSnapshot(
    { ...spend.revenue, paydayKeep: undefined },
    spend.expenses,
    now,
    spend,
  );
  if (live.status !== "active" || !live.entry || !live.endDate) return null;
  return {
    id: live.entry.id,
    startDate: live.entry.receivedOn,
    endDate: format(live.endDate, "yyyy-MM-dd"),
    daysLeft: live.daysLeft,
    income: live.entry.income ?? null,
    openingCash: live.balance,
    availableCash: Math.max(0, savingsMoney(live.remaining)),
    existingSavingsReserve: live.savingsReserved,
  };
}

function futureWindow(spend: AppData, now: Date, salary: number) {
  const payday = spend.revenue.payday || DEFAULT_PAYDAY;
  const shiftedPayday = nextWeekdayOnOrAfter(lastPaydayOnOrBefore(now, payday));
  const start = shiftedPayday > startOfDay(now) ? shiftedPayday : nextSalaryCreditAfter(now, payday);
  const end = subDays(nextSalaryCreditAfter(start, payday), 1);
  const startDate = format(start, "yyyy-MM-dd");
  return {
    id: `future-${startDate}`,
    startDate,
    endDate: format(end, "yyyy-MM-dd"),
    daysLeft: daysInclusive(start, end),
    income: salary,
    openingCash: salary,
    availableCash: salary,
    existingSavingsReserve: 0,
  };
}

export function savingsCycleCommitments(
  cycle: Pick<SavingsPlanRequest, "startDate" | "endDate">,
  bills: { amountMnt: number | null }[],
  loans: { amount: number; dueDate: string }[],
) {
  const unpaidLoans = loans
    .filter(({ amount, dueDate }) => isSavingsDate(dueDate) && dueDate >= cycle.startDate &&
      dueDate <= cycle.endDate && isSavingsAmount(amount) && amount > 0)
    .map(({ amount, dueDate }) => ({ amount, dueDate }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const loanCommitments = savingsMoney(unpaidLoans.reduce((sum, loan) => sum + loan.amount, 0));
  const commitments = savingsMoney(
    bills.reduce((sum, bill) => sum + (bill.amountMnt ?? 0), 0) + loanCommitments,
  );
  return { unpaidLoans, loanCommitments, commitments };
}

export function savingsCycle(
  spend: AppData,
  subscriptions: SubscriptionsData,
  now: Date,
  futureSalary?: number,
) {
  if (spend.settings.currency !== "MNT") return null;
  const cycle = futureSalary === undefined
    ? currentWindow(spend, now)
    : futureWindow(spend, now, futureSalary);
  if (!cycle) return null;

  const bills = projectedOccurrences(subscriptions, format(now, "yyyy-MM-dd"), cycle.endDate).map((bill) => {
    const amount = billOriginalAmount(bill);
    const amountMnt = billAmount(bill);
    const recentPayment = subscriptions.payments
      .filter((payment) => payment.billId === bill.id)
      .reduce<(typeof subscriptions.payments)[number] | undefined>(
        (latest, payment) => !latest || payment.paidOn > latest.paidOn ? payment : latest,
        undefined,
      );
    return {
      name: bill.name.slice(0, 80),
      dueDate: bill.nextDue,
      currency: bill.currency ?? "MNT",
      amount,
      amountMnt: amount === 0 ? 0 : Number.isFinite(amountMnt) ? amountMnt : null,
      lastPaidMnt: recentPayment?.amount ?? null,
    };
  });
  const { unpaidLoans, loanCommitments, commitments } = savingsCycleCommitments(
    cycle, bills, activeLoans(spend.loans).map(loan => ({ amount: loanRemaining(loan), dueDate: loan.dueDate })),
  );
  return {
    ...cycle,
    bills,
    loans: unpaidLoans,
    loanCommitments,
    commitments,
    paydayKeep: paydayKeep(spend.revenue),
  };
}

export function savingsRecommendationInput(
  settings: PlannerSettings,
  spend: AppData,
  subscriptions: SubscriptionsData,
  now: Date,
  futureSalary?: number,
) {
  if (futureSalary !== undefined && (!isSavingsAmount(futureSalary) || futureSalary <= 0))
    throw new Error("Нутаас дээш хүчин төгөлдөр цалингаа оруулна уу.");

  const cycle = savingsCycle(spend, subscriptions, now, futureSalary);
  if (!cycle) throw new Error("Одоогийн зарцуулалтын мөчлөгийг эхлүүлнэ үү.");
  const today = format(now, "yyyy-MM-dd");
  const plan = validatePlanRequest({
    cycleId: cycle.id,
    startDate: cycle.startDate,
    endDate: cycle.endDate,
    asOfDate: today,
    income: cycle.income,
    availableCash: cycle.availableCash,
    commitments: cycle.commitments,
    livingCosts: 0,
    buffer: cycle.paydayKeep,
    accounts: savingsPlanAccounts(settings, true),
  });
  const from = format(subDays(now, 29), "yyyy-MM-dd");
  const expenses = limitExpenses(lifetimeExpenses(spend));
  const spending = new Map<string, number>();
  const labels = new Map(getCategories(spend.settings).map(({ id, label }) => [id, label]));
  const spendingDays = new Set<string>();
  for (const expense of expenses) {
    if (expense.date < from || expense.date > today || expense.amount <= 0 || expense.bet || expense.billOccurrenceId)
      continue;
    const category = (labels.get(expense.category) ?? "Other").slice(0, 80);
    spending.set(category, (spending.get(category) ?? 0) + expense.amount);
    spendingDays.add(expense.date);
  }
  const bankBalance = bankBalanceOn(spend, today);
  const future = futureSalary !== undefined;
  const observedCredits = (spend.bankTransactions ?? []).filter(
    (entry) => entry.direction === "income" && entry.date >= from && entry.date <= today,
  );
  const deposits = settings.goals.transactions.filter(
    (entry) => entry.date >= cycle.startDate && entry.date <= today,
  );
  const retirementDeposits = settings.depositHistory.filter((entry) => {
    const date = (entry.valueDate ?? entry.date).slice(0, 10);
    return date >= cycle.startDate && date <= today && entry.source !== "foresee" &&
      entry.reminderKind !== "interest" && !entry.note?.startsWith("Skipped ·");
  });
  return {
    plan,
    retirementProjection: savingsRecommendationProjection(
      retirementProjectionInput(settings, today),
      plan,
      future ? cycle.startDate : today,
    ),
    finances: {
      scenario: future ? "future salary" : "current cycle",
      today,
      daysLeft: cycle.daysLeft,
      openingCash: cycle.openingCash,
      existingSavingsReserve: cycle.existingSavingsReserve,
      recentSpending: {
        from,
        through: today,
        daysWithRecordedSpending: spendingDays.size,
        byCategory: [...spending].sort(([a], [b]) => a.localeCompare(b))
          .map(([category, amount]) => ({ category, amount: savingsMoney(amount) })),
      },
      trackingEnabled: isTrackingEnabled(spend.settings),
      currentDailySpendingLimit: currentDailyLimit(survivalWithBillHold(spend, now, subscriptions), spend.budget.dailyLimit, spend.settings.currency),
      monthlySpendingLimit: spend.budget.monthlyLimit ?? null,
      lastObservedBankBalance: bankBalance && {
        amount: bankBalance.balance,
        date: bankBalance.observedOn,
      },
      observedBankCredits: observedCredits.map(({ amount, date }) => ({ amount, date })),
      unpaidBills: cycle.bills,
      unpaidLoans: cycle.loans,
      loanCommitments: cycle.loanCommitments,
      plannedMonthlyRetirementContribution: settings.monthlyContribution,
      netContributionsThisCycle: plan.accounts.map(({ id }) => ({
        accountId: id,
        amount: savingsMoney(id === RETIREMENT_ACCOUNT_ID
          ? retirementDeposits.reduce((sum, entry) => sum + entry.amount, 0)
          : deposits.reduce((sum, entry) => entry.accountId === id ? sum + entry.amount : sum, 0)),
      })),
    },
  };
}

export type SavingsRecommendationInput = ReturnType<typeof savingsRecommendationInput>;

export function savingsRecommendationBasis(
  settings: PlannerSettings, spend: AppData, bills: SubscriptionsData, now: Date, futureSalary?: number,
) {
  const input = savingsRecommendationInput(settings, spend, bills, now, futureSalary);
  return {
    input,
    savedPlan: futureSalary === undefined ? latestSavingsPlan(settings.goals, input.plan.cycleId) : undefined,
    projectionInput: retirementProjectionInput(settings, input.finances.today),
  };
}

export function withRetirementImpact(recommendation: SavingsPlanDraft, basis: ReturnType<typeof savingsRecommendationBasis>) {
  const { retirementProjection } = basis.input;
  const amount = recommendation.allocations.find(({ accountId }) => accountId === RETIREMENT_ACCOUNT_ID)?.amount ?? 0;
  const retirementImpact = retirementProjection && amount > 0 ? {
    balanceWithoutTransfer: retirementProjection.balanceWithoutTransfer,
    balanceWithTransfer: projectSavings({
      ...basis.projectionInput,
      oneTimeDeposits: [{ date: retirementProjection.transferDate, amount }],
    }).finalBalance,
  } : undefined;
  return { ...recommendation, retirementImpact };
}

function savingsRecommendationProjection(input: ProjectionInput, plan: SavingsPlanRequest, transferDate: string) {
  const targetDate = plan.accounts.find(({ id }) => id === RETIREMENT_ACCOUNT_ID)?.targetDate;
  if (!targetDate || transferDate > targetDate) return null;

  const balanceWithoutTransfer = projectSavings(input).finalBalance;
  const referenceAmount = Math.floor(savingsPlanBudget(plan));
  const balanceWithReferenceTransfer = referenceAmount > 0
    ? projectSavings({ ...input, oneTimeDeposits: [{ date: transferDate, amount: referenceAmount }] }).finalBalance
    : balanceWithoutTransfer;
  if (!Number.isFinite(balanceWithoutTransfer) || !Number.isFinite(balanceWithReferenceTransfer)) return null;

  return {
    transferDate,
    balanceWithoutTransfer,
    referenceAmount,
    balanceWithReferenceTransfer,
    extraBalancePerMntTransferred: referenceAmount > 0
      ? (balanceWithReferenceTransfer - balanceWithoutTransfer) / referenceAmount
      : null,
  };
}

export function savingsPlanAccounts(
  settings: PlannerSettings,
  includeRetirement: boolean,
): SavingsPlanAccount[] {
  const { goals } = settings;
  const accounts = goals.accounts
    .filter((account) => !account.archived)
    .map((account) => {
      const balance = Math.max(
        0,
        savingsAccountBalance(account, goals.transactions),
      );
      const remaining =
        account.targetAmount === null
          ? null
          : Math.max(0, savingsMoney(account.targetAmount - balance));
      return {
        id: account.id,
        name: account.name,
        balance,
        remaining,
        priority: account.priority,
        targetDate: account.targetDate,
      };
    });
  return includeRetirement
    ? [
        {
          id: RETIREMENT_ACCOUNT_ID,
          name: goals.retirementName,
          balance: Math.max(0, settings.balance),
          remaining: null,
          targetDate: targetDateAtAge(settings.birthday, settings.targetRetirementAge),
        },
        ...accounts,
      ]
    : accounts;
}
