import { format } from "date-fns";
import type { AppData } from "@/modules/spend/types";
import { survivalSnapshot } from "@/modules/spend/lib/revenue";
import { paydayKeep } from "@/modules/spend/lib/savings";
import { activeLoans } from "@/modules/spend/lib/loans";
import {
  billAmount,
  unpaidOccurrences,
} from "@/modules/subscriptions/lib/calc";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { PlannerSettings } from "./defaults";
import {
  RETIREMENT_ACCOUNT_ID,
  savingsAccountBalance,
  savingsMoney,
  type SavingsPlanAccount,
} from "./goals";

export function savingsCycle(
  spend: AppData,
  subscriptions: SubscriptionsData,
  now: Date,
) {
  // Apply the payday buffer and upcoming obligations once, in the savings budget.
  const live = survivalSnapshot(
    { ...spend.revenue, paydayKeep: undefined },
    spend.expenses,
    now,
  );
  if (
    live.status !== "active" ||
    !live.entry ||
    !live.endDate ||
    spend.settings.currency !== "MNT"
  )
    return null;

  const endDate = format(live.endDate, "yyyy-MM-dd");
  const bills = unpaidOccurrences(subscriptions, endDate).map(billAmount);
  const pricedBills = bills.filter(Number.isFinite);
  const loans = activeLoans(spend.loans ?? []).filter(
    (loan) => loan.dueDate <= endDate,
  );

  return {
    id: live.entry.id,
    startDate: live.entry.receivedOn,
    endDate,
    income: live.entry.income,
    availableCash: Math.max(0, savingsMoney(live.remaining)),
    commitments: savingsMoney(
      pricedBills.reduce((sum, amount) => sum + amount, 0) +
        loans.reduce((sum, loan) => sum + loan.amount, 0),
    ),
    unknownBills: bills.length - pricedBills.length,
    paydayKeep: paydayKeep(spend.revenue),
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
          priority: "medium",
          targetDate: null,
        },
        ...accounts,
      ]
    : accounts;
}
