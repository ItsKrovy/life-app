import { format } from "date-fns";
import { cycleEssentialHold } from "@/modules/subscriptions/lib/advice";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { AppData } from "../types";
import type { BankHistory } from "./bank-ledger";
import { survivalSnapshot, type SurvivalSnapshot } from "./revenue";

/** Planning snapshot with unpaid essential bills held out of the balance. */
export function survivalWithBillHold(
  data: Pick<AppData, "revenue" | "expenses"> & BankHistory,
  now = new Date(),
  subscriptions?: SubscriptionsData | null,
): SurvivalSnapshot {
  const { revenue, expenses } = data;
  const rough = survivalSnapshot(revenue, expenses, now, data);
  if (!subscriptions || rough.status !== "active" || !rough.cycleStart || !rough.endDate) {
    return rough;
  }
  const hold = cycleEssentialHold(subscriptions, {
    startDate: format(rough.cycleStart, "yyyy-MM-dd"),
    endDate: format(rough.endDate, "yyyy-MM-dd"),
  }, format(now, "yyyy-MM-dd"));
  if (hold == null || hold <= 0) return rough;
  return survivalSnapshot(revenue, expenses, now, { ...data, billReserve: hold });
}
