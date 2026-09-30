import { setPlannerSettings } from "./planner-store";
import {
  recordSavingsReminder,
  skipSavingsReminder as skipReminder,
  type SavingsReminder,
} from "./reminders";

export function initializeSavingsReminders(month: string) {
  setPlannerSettings((settings) =>
    settings.reminderStartMonth
      ? settings
      : { ...settings, reminderStartMonth: month },
  );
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
