import { format } from "date-fns";
import { cycleEssentialHold } from "@/modules/subscriptions/lib/advice";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { Expense, RevenueConfig } from "../types";
import { survivalSnapshot, type SurvivalSnapshot } from "./revenue";

/** Planning snapshot with unpaid essential bills held out of the balance. */
export function survivalWithBillHold(
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
  subscriptions?: SubscriptionsData | null,
): SurvivalSnapshot {
  const rough = survivalSnapshot(config, expenses, now);
  if (!subscriptions || rough.status !== "active" || !rough.cycleStart || !rough.endDate) {
    return rough;
  }
  const hold = cycleEssentialHold(subscriptions, {
    startDate: format(rough.cycleStart, "yyyy-MM-dd"),
    endDate: format(rough.endDate, "yyyy-MM-dd"),
  }, format(now, "yyyy-MM-dd"));
  if (hold == null || hold <= 0) return rough;
  return survivalSnapshot(config, expenses, now, { billReserve: hold });
}
