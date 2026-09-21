import { advanceDue, todayKey, billAmount } from "./calc";
import type { Bill, SubscriptionsData } from "./types";

/** Reserve unpaid occurrences through the next seven days, without creating expenses. */
export function billAdvice(
  data: SubscriptionsData,
  leftover: number | null,
  today = todayKey(),
  currency = "MNT",
) {
  const active = data.bills
    .filter((b) => !b.paused)
    .sort(
      (a, b) => a.nextDue.localeCompare(b.nextDue) || a.id.localeCompare(b.id),
    );
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 7);
  const through = end.toISOString().slice(0, 10);
  let dueSoonTotal = 0;
  let dueSoonCount = 0;
  let overdueCount = 0;
  for (const bill of active) {
    let occurrence: Bill = bill;
    while (occurrence.nextDue <= through) {
      dueSoonTotal += billAmount(bill);
      dueSoonCount++;
      if (occurrence.nextDue < today) overdueCount++;
      occurrence = { ...occurrence, nextDue: advanceDue(occurrence) };
    }
  }
  // Bills are entered in MNT. Do not compare against a different spending currency.
  const available =
    Number.isFinite(dueSoonTotal) &&
    currency === "MNT" &&
    leftover !== null &&
    Number.isFinite(leftover)
      ? Math.max(0, leftover)
      : null;
  return {
    fxStatus: data.fxStatus,
    asOf: today,
    through,
    next: active[0]
      ? {
          id: active[0].id,
          name: active[0].name.slice(0, 100),
          amount: billAmount(active[0]),
          nextDue: active[0].nextDue,
        }
      : null,
    dueSoonTotal,
    dueSoonCount,
    overdueCount,
    leftover: available,
    shortfall:
      available === null ? null : Math.max(0, dueSoonTotal - available),
    safeToSpend:
      available === null ? null : Math.max(0, available - dueSoonTotal),
  };
}
export type BillAdvice = ReturnType<typeof billAdvice>;
