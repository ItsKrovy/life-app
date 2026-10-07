import { format } from "date-fns";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { Expense, RevenueConfig } from "../types";
import { survivalWithBillHold } from "./bill-hold";
import { confidentSpendBuffer, liveWindowExpenses, recoveryDays, totalOnDate, trackingPace } from "./stats";

/** Calculate an additional ordinary purchase without changing any stored data. */
export function spendPreview(input: {
  amount: number;
  expenses: Expense[];
  revenue: RevenueConfig;
  dailyLimit: number;
  subscriptions?: SubscriptionsData | null;
  now: Date;
}) {
  const amount = Number.isFinite(input.amount) ? Math.max(0, input.amount) : 0;
  const expenses = amount > 0 ? [...input.expenses, {
    id: "spend-preview", amount, category: "other" as const, note: "Preview",
    date: format(input.now, "yyyy-MM-dd"), createdAt: input.now.toISOString(),
  }] : input.expenses;
  const survival = survivalWithBillHold(input.revenue, expenses, input.now, input.subscriptions);
  const window = liveWindowExpenses(expenses, input.revenue);
  const today = totalOnDate(window, input.now);
  const pace = trackingPace(window, input.dailyLimit, input.now);
  const buffer = confidentSpendBuffer(survival, expenses, input.dailyLimit, input.now);
  const days = buffer?.daysElapsed || pace.days || 1;
  const spent = buffer?.spent ?? pace.total;
  return {
    survival, today,
    recovery: recoveryDays(spent, days, input.dailyLimit),
    overToday: input.dailyLimit > 0 ? Math.max(0, today - input.dailyLimit) : null,
  };
}
