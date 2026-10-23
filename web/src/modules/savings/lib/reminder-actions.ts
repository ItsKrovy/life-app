import { reconcileRecordedTransfers } from "./reminder-transfers";
import { getPlannerSnapshot, setPlannerSettings } from "./planner-store";
import { spendStore } from "@/modules/spend/lib/store";
import { updateAppData } from "@/modules/spend/lib/storage";
import {
  recordSavingsReminder,
  skipSavingsReminder as skipReminder,
  type SavingsReminder,
} from "./reminders";

export function initializeSavingsReminders(month: string) {
  setPlannerSettings((settings) => {
    if (settings.reminderStartMonth) return settings;
    const trackedMonths = [month, ...settings.interestBaselines.map((row) => row.month)];
    if (settings.accrualOpeningBalance)
      trackedMonths.push(settings.accrualOpeningBalance.effectiveDate.slice(0, 7));
    return { ...settings, reminderStartMonth: trackedMonths.sort()[0] };
  });
}

export async function completeSavingsReminder(
  reminder: SavingsReminder,
  amount: number,
  date: string,
) {
  setPlannerSettings((settings) =>
    recordSavingsReminder(settings, reminder, amount, date),
  );
  await reconcileSavingsTransfers();
}

export async function reconcileSavingsTransfers(): Promise<void> {
  if (["boot", "loading", "conflict"].includes(spendStore.getStorage().status)) return;
  const current = spendStore.get();
  const next = reconcileRecordedTransfers(current, getPlannerSnapshot());
  if (next !== current) await updateAppData(() => next);
}

export function skipSavingsReminder(reminder: SavingsReminder, date: string) {
  setPlannerSettings((settings) => skipReminder(settings, reminder, date));
}
