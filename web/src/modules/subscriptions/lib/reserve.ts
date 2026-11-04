import { billAmount, daysUntil, occurrenceId, unpaidSchedules } from "./calc";
import type { SubscriptionsData } from "./types";

export type BillMatch = {
  billId: string;
  occurrenceId: string;
  name: string;
  dueDate: string;
  essential: boolean;
  matchedBy: "remarks" | "name" | "amount";
};

/**
 * Explicit remarks match any active bill, with the closest MNT amount winning.
 * Essentials without configured remarks retain the name/unique-amount fallback.
 */
export function matchBillCharge(
  data: SubscriptionsData,
  remarks: string,
  amount: number,
  date: string,
): BillMatch | null {
  const rounded = Math.round(amount);
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
  const text = normalize(remarks);
  const schedules = unpaidSchedules(data);
  if (!text || !Number.isFinite(amount) || amount <= 0) return null;
  const configured = schedules.filter((bill) => {
    const match = normalize(bill.remarks ?? "");
    return match.length > 0 && text.includes(match);
  }).sort((a, b) => {
    // An unavailable FX estimate cannot be compared to the SMS's MNT amount.
    const distance = (value: number) => Number.isFinite(value) ? Math.abs(value - amount) : Infinity;
    const aDistance = distance(billAmount(a));
    const bDistance = distance(billAmount(b));
    return (aDistance === bDistance ? 0 : aDistance < bDistance ? -1 : 1)
      || Math.abs(daysUntil(a.nextDue, date)) - Math.abs(daysUntil(b.nextDue, date))
      || a.nextDue.localeCompare(b.nextDue)
      || a.id.localeCompare(b.id);
  });
  const active = schedules.filter((bill) => bill.essential === true && !bill.remarks?.trim());
  const named = active.filter((bill) => {
    const name = bill.name.trim().toLowerCase();
    return name.length >= 4 && text.includes(name);
  });
  const namedPick = named.length === 1
    ? named[0]
    : named.find((bill) => Number.isFinite(billAmount(bill)) && Math.round(billAmount(bill)) === rounded)
      ?? named[0];
  const pick = configured[0] ?? namedPick ?? (() => {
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
    essential: pick.essential === true,
    matchedBy: configured.length ? "remarks" : namedPick ? "name" : "amount",
  };
}
