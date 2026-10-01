import { billAmount, daysUntil, occurrenceId, unpaidSchedules } from "./calc";
import type { SubscriptionsData } from "./types";

export type EssentialMatch = {
  billId: string;
  occurrenceId: string;
  name: string;
  dueDate: string;
};

/**
 * A bank debit settles an essential bill when the remarks name it, or when
 * exactly one essential bill has this amount and is due within three days.
 */
export function matchEssentialCharge(
  data: SubscriptionsData,
  remarks: string,
  amount: number,
  date: string,
): EssentialMatch | null {
  const rounded = Math.round(amount);
  const text = remarks.trim().toLowerCase();
  const active = unpaidSchedules(data).filter((bill) => bill.essential === true);
  if (!active.length || !Number.isFinite(rounded) || rounded <= 0) return null;
  const named = active.filter((bill) => {
    const name = bill.name.trim().toLowerCase();
    return name.length >= 4 && text.includes(name);
  });
  const namedPick = named.length === 1
    ? named[0]
    : named.find((bill) => Number.isFinite(billAmount(bill)) && Math.round(billAmount(bill)) === rounded)
      ?? named[0];
  const pick = namedPick ?? (() => {
    const priced = active.filter((bill) => {
      const value = billAmount(bill);
      return Number.isFinite(value)
        && Math.round(value) === rounded
        && Math.abs(daysUntil(bill.nextDue, date)) <= 3;
    });
    return priced.length === 1 ? priced[0] : undefined;
  })();
  if (!pick) return null;
  return {
    billId: pick.id,
    occurrenceId: occurrenceId(pick.id, pick.nextDue),
    name: pick.name,
    dueDate: pick.nextDue,
  };
}
