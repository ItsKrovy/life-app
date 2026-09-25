import { advanceDue, billAmount, daysUntil, todayKey } from "./calc";
import { servicePeriod } from "./period";
import type { Bill, SubscriptionsData } from "./types";

function periodFields(bill: Bill) {
  const period = servicePeriod(bill);
  return period ? { periodStart: period.start, periodEnd: period.end } : {};
}

/** Upcoming occurrences are automatically held from leftover inside this window. */
export const AUTO_COVER_HORIZON_DAYS = 10;
export type CoverageState = "covered" | "partial" | "shortfall" | "unknown";

export function isBillAutoCovered(bill: Bill, today = todayKey()): boolean {
  return !bill.paused && daysUntil(bill.nextDue, today) <= AUTO_COVER_HORIZON_DAYS;
}

export function isBillCovered(bill: Bill, today = todayKey()): boolean {
  return !bill.paused && (
    bill.coverFromLeftoverDue === bill.nextDue || isBillAutoCovered(bill, today)
  );
}

export function billAdvice(
  data: SubscriptionsData,
  leftover: number | null,
  today = todayKey(),
  currency = "MNT",
  dailyPlan?: number | null,
) {
  const active = data.bills.filter((b) => !b.paused).sort(
    (a, b) => a.nextDue.localeCompare(b.nextDue) || a.id.localeCompare(b.id),
  );
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + AUTO_COVER_HORIZON_DAYS);
  const through = end.toISOString().slice(0, 10);
  let dueSoonTotal = 0;
  let dueSoonCount = 0;
  let overdueCount = 0;
  for (const bill of active) {
    let occurrence: Bill = bill;
    while (occurrence.nextDue <= through) {
      const amount = billAmount(bill);
      if (Number.isFinite(amount)) dueSoonTotal += Math.max(0, amount);
      dueSoonCount++;
      if (occurrence.nextDue < today) overdueCount++;
      occurrence = { ...occurrence, nextDue: advanceDue(occurrence) };
    }
  }

  const markedBills = active.filter((bill) => isBillCovered(bill, today));
  const amountsKnown = markedBills.every((bill) => Number.isFinite(billAmount(bill)));
  const rawLeftover = leftover !== null && Number.isFinite(leftover)
    ? Math.max(0, leftover) : null;
  const known = currency === "MNT" && rawLeftover !== null && amountsKnown;
  const markedTotal = amountsKnown
    ? markedBills.reduce((sum, bill) => sum + Math.max(0, billAmount(bill)), 0)
    : null;
  const spendableAfterBills = !known || markedTotal === null
    ? null : Math.max(0, rawLeftover - markedTotal);
  const shortfall = !known || markedTotal === null
    ? null : Math.max(0, markedTotal - rawLeftover);
  const trustedPlan = Number.isFinite(dailyPlan) && (dailyPlan ?? 0) > 0
    ? Math.max(0, dailyPlan!) : null;
  const zeroSpendDays = shortfall && trustedPlan
    ? Math.ceil(shortfall / trustedPlan) : shortfall === 0 ? 0 : null;

  let remaining = rawLeftover ?? 0;
  let cumulativeShortfall = 0;
  const marked = markedBills.map((bill) => {
    const amount = Math.max(0, billAmount(bill));
    const allocated = known ? Math.min(remaining, amount) : null;
    if (known) remaining = Math.max(0, remaining - amount);
    const itemShortfall = allocated === null ? null : Math.max(0, amount - allocated);
    // Future savings are shared: later bills must also fund earlier commitments.
    if (itemShortfall !== null) cumulativeShortfall += itemShortfall;
    const itemZeroSpendDays = itemShortfall === null ? null
      : cumulativeShortfall === 0 ? 0
      : trustedPlan ? Math.ceil(cumulativeShortfall / trustedPlan) : null;
    const until = daysUntil(bill.nextDue, today);
    const coverage: CoverageState = allocated === null ? "unknown"
      : allocated >= amount ? "covered" : allocated > 0 ? "partial" : "shortfall";
    return {
      id: bill.id, name: bill.name.slice(0, 100), amount,
      nextDue: bill.nextDue, daysUntil: until, allocated,
      shortfall: itemShortfall, zeroSpendDays: itemZeroSpendDays,
      achievableByDue: itemZeroSpendDays === null ? null
        : until >= 0 && itemZeroSpendDays <= until,
      coverage,
      ...periodFields(bill),
    };
  });

  return {
    fxStatus: data.fxStatus, asOf: today, through,
    next: active[0] ? {
      id: active[0].id, name: active[0].name.slice(0, 100),
      amount: billAmount(active[0]), nextDue: active[0].nextDue,
      ...periodFields(active[0]),
    } : null,
    dueSoonTotal: Math.max(0, dueSoonTotal), dueSoonCount, overdueCount,
    marked, markedCount: marked.length, markedTotal, rawLeftover,
    spendableAfterBills, shortfall, zeroSpendDays, dailyPlan: trustedPlan,
    // Compatibility aliases for older clients during rollout.
    leftover: rawLeftover, safeToSpend: spendableAfterBills,
  };
}

export type BillAdvice = ReturnType<typeof billAdvice>;
