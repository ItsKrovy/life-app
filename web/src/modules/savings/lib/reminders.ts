import {
  addMonths,
  differenceInCalendarDays,
  format,
  startOfMonth,
} from "date-fns";
import type { AppData } from "@/modules/spend/types";
import {
  lastPaydayOnOrBefore,
  nextPaydayAfter,
} from "@/modules/spend/lib/revenue";
import type { PlannerSettings } from "./defaults";
import { calculateMonthlyAccrual } from "./interest-accrual";

export type SavingsReminder = {
  id: string;
  kind: "interest" | "transfer";
  dueDate: string;
  label: string;
  suggestedAmount: number;
  cycleEntryId?: string;
  earningMonth?: string;
  estimatedGross?: number | null;
  estimatedTax?: number | null;
  estimatedNet?: number | null;
};

/** Generate all outstanding periods, including months when the app wasn't opened. */
export function pendingSavingsReminders(
  data: AppData,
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
      label: format(cursor, "MMMM yyyy"),
      suggestedAmount: estimate.projectedNet ?? estimate.netAccrued ?? 0,
      earningMonth: month,
      estimatedGross: estimate.projectedGross ?? estimate.grossAccrued,
      estimatedTax: estimate.projectedTax ?? estimate.estimatedTax,
      estimatedNet: estimate.projectedNet ?? estimate.netAccrued,
    });
  }
  // Monthly transfers use self-tax only and follow an actual recorded cycle.
  // The payday gives early/late salary cycles a stable reminder identity.
  for (const cycle of [...data.archives, data]) {
    const suggestedAmount = Math.max(
      0,
      cycle.revenue.selfTaxDue ?? cycle.revenue.selfTaxDeducted ?? cycle.selfTax.accrued,
    );
    if (suggestedAmount <= 0) continue;
    for (const entry of cycle.revenue.entries) {
      if (entry.receivedOn.slice(0, 7) < start || entry.receivedOn > today)
        continue;
      const received = new Date(`${entry.receivedOn}T12:00:00`);
      const previous = lastPaydayOnOrBefore(received, data.revenue.payday);
      const next = nextPaydayAfter(received, data.revenue.payday);
      const previousGap = differenceInCalendarDays(received, previous);
      const nextGap = differenceInCalendarDays(next, received);
      const nearest = previousGap <= nextGap ? previous : next;
      // Early/late salary and the scheduled payday are one transfer. Unrelated
      // cycles outside that week retain their own durable reminder identity.
      const key =
        Math.min(previousGap, nextGap) <= 7
          ? format(nearest, "yyyy-MM-dd")
          : `cycle:${entry.id}`;
      add({
        id: `reminder:transfer:${key}`,
        kind: "transfer",
        dueDate: entry.receivedOn,
        label: `Cycle · ${format(new Date(`${entry.receivedOn}T12:00:00`), "MMM d")}`,
        suggestedAmount,
        cycleEntryId: entry.id,
      });
    }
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
  if (
    !Number.isFinite(amount) ||
    amount > Number.MAX_SAFE_INTEGER / 100 ||
    amount < 0 ||
    (reminder.kind === "transfer" && Math.round(amount * 100) <= 0)
  ) {
    throw new Error(
      reminder.kind === "interest"
        ? "Enter a valid interest amount, including 0 if none was received."
        : "Enter the amount you actually transferred, greater than 0.",
    );
  }
  const rounded = Math.round((amount + Number.EPSILON) * 100) / 100;
  const existing = settings.depositHistory.find((row) => row.sourceId === reminder.id);
  if (existing) {
    if (reminder.kind !== "interest" || existing.amount === rounded) return settings;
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
    totalInterestEarned:
      settings.totalInterestEarned +
      (reminder.kind === "interest" ? rounded : 0),
    depositHistory: [
      {
        id: reminder.id,
        source: "spend",
        sourceId: reminder.id,
        reminderKind: reminder.kind,
        amount: rounded,
        date,
        valueDate: date,
        earningMonth: reminder.kind === "interest" ? (reminder.earningMonth ?? reminder.id.slice(-7)) : undefined,
        selfTaxTransfer: reminder.kind === "transfer" && reminder.cycleEntryId
          ? { cycleEntryId: reminder.cycleEntryId, accrued: reminder.suggestedAmount }
          : undefined,
        note:
          reminder.kind === "interest"
            ? `Interest received · ${reminder.label}`
            : `Self-tax to savings · ${reminder.label}`,
      },
      ...settings.depositHistory,
    ],
  };
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Dismiss a reminder without recording money or changing the savings balance. */
export function skipSavingsReminder(
  settings: PlannerSettings,
  reminder: SavingsReminder,
  date: string,
): PlannerSettings {
  if (settings.depositHistory.some((row) => row.sourceId === reminder.id))
    return settings;
  return {
    ...settings,
    depositHistory: [
      {
        id: reminder.id,
        source: "spend",
        sourceId: reminder.id,
        reminderKind: reminder.kind,
        amount: 0,
        date,
        note: `Skipped · ${reminder.label}`,
      },
      ...settings.depositHistory,
    ],
  };
}
