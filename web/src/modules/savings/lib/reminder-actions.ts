import { setPlannerSettings } from "./planner-store";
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

export function completeSavingsReminder(
  reminder: SavingsReminder,
  amount: number,
  date: string,
) {
  setPlannerSettings((settings) =>
    recordSavingsReminder(settings, reminder, amount, date),
  );
}

export function skipSavingsReminder(reminder: SavingsReminder, date: string) {
  setPlannerSettings((settings) => skipReminder(settings, reminder, date));
}
