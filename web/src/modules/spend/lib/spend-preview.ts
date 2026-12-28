import { addDays, format, isValid, parseISO, startOfDay } from "date-fns";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { AppData } from "../types";
import { survivalWithBillHold } from "./bill-hold";
import { cashRecoveryDeficit, confidentSpendBuffer, liveWindowExpenses, recoverySnapshot, spendingPlanDaily, totalOnDate, trackingPace } from "./stats";

export type SpendSchedule = { frequency: "once" | "daily" | "weekly"; startDate: string; weekday?: number };

/** Reserve hypothetical purchases in the current window without saving expenses. */
export function spendPreview(input: Pick<AppData, "expenses" | "revenue" | "bankTransactions" | "dailyBalances" | "bankSwitch"> & {
  amount: number;
  schedule?: SpendSchedule;
  dailyLimit: number;
  subscriptions?: SubscriptionsData | null;
  now: Date;
}) {
  const amount = Number.isFinite(input.amount) ? Math.max(0, input.amount) : 0;
  const baseline = survivalWithBillHold(input, input.now, input.subscriptions);
  const todayDate = format(input.now, "yyyy-MM-dd");
  const schedule = input.schedule ?? { frequency: "once", startDate: todayDate };
  const start = parseISO(schedule.startDate);
  const end = baseline.endDate;
  const dates: string[] = [];
  const validSchedule = isValid(start) && schedule.startDate >= todayDate;
  if (validSchedule) {
    if (schedule.frequency === "once") {
      if (!end || startOfDay(start) <= startOfDay(end)) dates.push(schedule.startDate);
    } else if (baseline.status === "active" && end) {
      for (let day = startOfDay(start); day <= startOfDay(end); day = addDays(day, 1)) {
        if (schedule.frequency === "daily" || day.getDay() === (schedule.weekday ?? start.getDay())) {
          dates.push(format(day, "yyyy-MM-dd"));
        }
      }
    }
  }
  const total = amount * dates.length;
  const survival = baseline.status === "active" ? {
    ...baseline, remaining: baseline.remaining - total,
    dailySurvival: (baseline.remaining - total) / baseline.daysLeft,
  } : baseline;
  const window = liveWindowExpenses(input.expenses, input.revenue, baseline.budgetReset, input.bankTransactions);
  const today = totalOnDate(window, input.now) + (dates.includes(todayDate) ? amount : 0);
  const pace = trackingPace(window, input.dailyLimit, input.now);
  const dailyPlan = spendingPlanDaily(baseline, input.dailyLimit);
  const buffer = confidentSpendBuffer(baseline, input.expenses, dailyPlan, input.now);
  const days = buffer?.daysElapsed || pace.days || 1;
  const spent = (buffer?.spent ?? pace.total) + total;
  const projectedBuffer = {
    amount: 0, expected: dailyPlan * days, daysElapsed: days, spent, dailyPlan,
    cashDeficit: survival.status === "active"
      ? cashRecoveryDeficit(survival.remaining, dailyPlan, survival.daysLeft)
      : 0,
  };
  return {
    survival, today, dates, total, validSchedule,
    baselineDaily: baseline.dailySurvival,
    recovery: recoverySnapshot(pace, projectedBuffer, dailyPlan).recoveryDays,
    overToday: input.dailyLimit > 0 ? Math.max(0, today - input.dailyLimit) : null,
  };
}
