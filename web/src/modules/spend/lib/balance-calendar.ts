import { eachDayOfInterval, endOfMonth, format, startOfMonth } from "date-fns";
import type { AppData, DailyBankBalance } from "../types";
import { bankBalanceOn } from "./bank-ledger";

export type BalanceCalendarDay = {
  date: string;
  snapshot: DailyBankBalance | null;
  carried: boolean;
  future: boolean;
  income: number;
  outgoing: number;
  transactions: number;
};

/** Read saved bank history; never turn planning balances or future dates into observations. */
export function buildBalanceCalendar(
  data: AppData,
  month: Date,
  now: Date,
): BalanceCalendarDay[] {
  const today = format(now, "yyyy-MM-dd");
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }).map((day) => {
    const date = format(day, "yyyy-MM-dd");
    const future = date > today;
    const snapshot = future ? null : bankBalanceOn(data, date);
    return { date, snapshot, carried: !!snapshot && snapshot.observedOn < date,
      future, income: 0, outgoing: 0, transactions: 0 };
  });
  const byDate = new Map(days.map((day) => [day.date, day]));
  for (const transaction of data.bankTransactions ?? []) {
    const day = byDate.get(transaction.date);
    if (!day || day.future) continue;
    day.transactions++;
    if (transaction.direction === "income") day.income += transaction.amount;
    else day.outgoing += transaction.amount;
  }
  for (const day of days) {
    day.income = Math.round(day.income * 100) / 100;
    day.outgoing = Math.round(day.outgoing * 100) / 100;
  }
  return days;
}
