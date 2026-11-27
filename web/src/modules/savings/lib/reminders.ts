import {
  addMonths,
  format,
  startOfMonth,
} from "date-fns";
import type { PlannerSettings } from "./defaults";
import { calculateMonthlyAccrual } from "./interest-accrual";

export type SavingsReminder = {
  id: string;
  kind: "interest";
  dueDate: string;
  label: string;
  suggestedAmount: number;
  earningMonth?: string;
  estimatedGross?: number | null;
  estimatedTax?: number | null;
  estimatedNet?: number | null;
};

/** Generate all outstanding periods, including months when the app wasn't opened. */
export function pendingSavingsReminders(
  settings: PlannerSettings,
  now: Date,
): SavingsReminder[] {
  const today = format(now, "yyyy-MM-dd");
  const start = settings.reminderStartMonth ?? format(now, "yyyy-MM");
  const paid = new Set(settings.depositHistory.map((row) => row.sourceId));
  const reminders = new Map<string, SavingsReminder>();
  const monthStart = new Date(`${start}-01T12:00:00`);
  const currentMonth = startOfMonth(now);
  const add = (reminder: SavingsReminder) => {
    if (reminder.dueDate <= today && !paid.has(reminder.id))
      reminders.set(reminder.id, reminder);
  };
  for (
    let cursor = startOfMonth(monthStart);
    cursor < currentMonth;
    cursor = addMonths(cursor, 1)
  ) {
    const month = format(cursor, "yyyy-MM");
    const estimate = calculateMonthlyAccrual(
      settings,
      month,
      format(addMonths(cursor, 1), "yyyy-MM-01"),
    );
    add({
      id: `reminder:interest:${month}`,
      kind: "interest",
      dueDate: format(addMonths(cursor, 1), "yyyy-MM-01"),
      label: format(cursor, "yyyy 'оны' M-'р' 'сар'"),
      suggestedAmount: estimate.projectedNet ?? estimate.netAccrued ?? 0,
      earningMonth: month,
      estimatedGross: estimate.projectedGross ?? estimate.grossAccrued,
      estimatedTax: estimate.projectedTax ?? estimate.estimatedTax,
      estimatedNet: estimate.projectedNet ?? estimate.netAccrued,
    });
  }
  return [...reminders.values()].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) || a.kind.localeCompare(b.kind),
  );
}

/** One ledger write is both the money record and the completion receipt. */
export function recordSavingsReminder(
  settings: PlannerSettings,
  reminder: SavingsReminder,
  amount: number,
  date: string,
): PlannerSettings {
  if (reminder.kind !== "interest") throw new Error("Энэ сануулга одоо ашиглагдахгүй байна.");
  if (
    !Number.isFinite(amount) ||
    amount > Number.MAX_SAFE_INTEGER / 100 ||
    amount < 0
  ) {
    throw new Error("Хэрэв ямар ч ашиг аваагүй бол 0-ийг багтаасан хүчин төгөлдөр хүүгийн хэмжээг оруулна уу.");
  }
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  const existing = settings.depositHistory.find((row) => row.sourceId === reminder.id);
  if (existing) {
    if (existing.amount === rounded) return settings;
    const delta = roundMoney(rounded - existing.amount);
    return {
      ...settings,
      balance: roundMoney(settings.balance + delta),
      totalInterestEarned: roundMoney(settings.totalInterestEarned + delta),
      depositHistory: settings.depositHistory.map((row) =>
        row.sourceId === reminder.id
          ? {
              ...row,
              amount: rounded,
              date,
              valueDate: date,
              earningMonth: reminder.earningMonth ?? reminder.id.slice(-7),
              corrections: [
                ...(row.corrections ?? []),
                { amount: row.amount, date: row.date, correctedAt: new Date().toISOString() },
              ],
            }
          : row,
      ),
    };
  }
  return {
    ...settings,
    balance: Math.round((settings.balance + rounded) * 100) / 100,
    totalInterestEarned: settings.totalInterestEarned + rounded,
    depositHistory: [
      {
        id: reminder.id,
        source: "spend",
        sourceId: reminder.id,
        reminderKind: reminder.kind,
        amount: rounded,
        date,
        valueDate: date,
        earningMonth: reminder.earningMonth ?? reminder.id.slice(-7),
        note: `Interest received · ${reminder.label}`,
      },
      ...settings.depositHistory,
    ],
  };
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
