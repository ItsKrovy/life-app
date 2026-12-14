import { billAmount, daysUntil, todayKey, occurrenceId, projectedOccurrences, upcomingSchedules, unpaidSchedules } from "./calc";
import { hourlyRefill } from "./hourly";
import { servicePeriod } from "./period";
import { validDate, type Bill, type SubscriptionsData } from "./types";

export type BillFundingWindow = { endDate: string; remaining: number; recoveryDeficit?: number };
export type FinancialCycle = { startDate: string; endDate: string };
export type ReservedFundStatus = "active" | "incomplete" | "no_cycle";

function periodFields(bill: Bill) {
  const period = servicePeriod(bill);
  const estimate = bill.hourlyCredit && hourlyRefill(bill.hourlyCredit);
  return {
    ...(period ? { periodStart: period.start, periodEnd: period.end } : {}),
    ...(estimate ? { estimatedAt: estimate.dueAt } : {}),
  };
}

function validFinancialCycle(cycle?: FinancialCycle | null): FinancialCycle | null {
  return cycle && validDate(cycle.startDate) && validDate(cycle.endDate) && cycle.startDate <= cycle.endDate
    ? cycle : null;
}

function withinCycleEnd(bill: Bill, cycle?: FinancialCycle | null): boolean {
  const window = validFinancialCycle(cycle);
  return !window || bill.nextDue <= window.endDate;
}

/** Upcoming occurrences are automatically held from leftover inside this window. */
export const AUTO_COVER_HORIZON_DAYS = 10;
export type CoverageState = "covered" | "partial" | "shortfall" | "unknown";

/** Essential occurrences the active cycle already holds out of the balance. */
export function isHeldByReservedFund(bill: Bill, cycle?: FinancialCycle | null, today = todayKey()): boolean {
  return bill.essential === true
    && !bill.paused
    && !!cycle
    && validDate(cycle.startDate)
    && validDate(cycle.endDate)
    && cycle.startDate <= cycle.endDate
    && (bill.frequency !== "hourly" || bill.nextDue >= today)
    && bill.nextDue <= cycle.endDate;
}

export function isBillAutoCovered(
  bill: Bill,
  today = todayKey(),
  cycle?: FinancialCycle | null,
): boolean {
  return !bill.paused
    && withinCycleEnd(bill, cycle)
    && !isHeldByReservedFund(bill, cycle, today)
    && (bill.frequency !== "hourly" || bill.nextDue >= today)
    && daysUntil(bill.nextDue, today) <= AUTO_COVER_HORIZON_DAYS;
}

/** Unpaid essential occurrences still held from the balance for this cycle. Null when an estimate is missing. */
export function cycleEssentialHold(
  data: SubscriptionsData,
  cycle: FinancialCycle | null | undefined,
  today = todayKey(),
): number | null {
  const advice = billAdvice(data, null, today, "MNT", null, null, cycle ?? null);
  return advice.reservedFund.required;
}

export function isBillCovered(
  bill: Bill,
  today = todayKey(),
  cycle?: FinancialCycle | null,
): boolean {
  return !bill.paused && withinCycleEnd(bill, cycle) && (
    isHeldByReservedFund(bill, cycle, today)
    || bill.coverFromLeftoverDue === bill.nextDue
    || isBillAutoCovered(bill, today, cycle)
  );
}

export function billAdvice(
  data: SubscriptionsData,
  leftover: number | null,
  today = todayKey(),
  currency = "MNT",
  dailyPlan?: number | null,
  funding?: BillFundingWindow | null,
  cycle?: FinancialCycle | null,
) {
  const validCycle = validFinancialCycle(cycle);
  const active = upcomingSchedules(data, today).filter((bill) => withinCycleEnd(bill, validCycle));
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + AUTO_COVER_HORIZON_DAYS);
  const through = end.toISOString().slice(0, 10);
  const occurrences = projectedOccurrences(data, today, through).filter((bill) => withinCycleEnd(bill, validCycle));
  const dueSoon = occurrences.filter((bill) => bill.nextDue <= through);
  const dueSoonTotal = dueSoon.every((bill) => Number.isFinite(billAmount(bill)))
    ? dueSoon.reduce((sum, bill) => sum + Math.max(0, billAmount(bill)), 0) : null;
  const dueSoonCount = dueSoon.length;
  const overdueCount = dueSoon.filter((bill) => bill.nextDue < today).length;
  // A cycle includes its inclusive end date. Arrears before the start remain
  // payable and join the fund; the following cycle begins the next day.
  const cycleBills = validCycle
    ? projectedOccurrences(data, today, validCycle.endDate)
        .filter((bill) => isHeldByReservedFund(bill, validCycle, today))
    : [];
  const cycleIds = new Set(
    cycleBills.map((bill) => occurrenceId(bill.id, bill.nextDue)),
  );
  const cycleAmountsKnown = cycleBills.every((bill) => Number.isFinite(billAmount(bill)));
  const reservedRequired = validCycle && cycleAmountsKnown
    ? cycleBills.reduce((sum, bill) => sum + Math.max(0, billAmount(bill)), 0)
    : null;
  const manuallyHeld = unpaidSchedules(data).filter(
    (bill) => bill.coverFromLeftoverDue === bill.nextDue && withinCycleEnd(bill, validCycle),
  );
  // A priced fund already removed these essentials from the balance.
  // Commitments then track everything else: non-essentials due within ten
  // days and manual covers through the cycle end, plus essentials the fund
  // has not taken. An unpriced
  // fund keeps its essentials here so coverage stays unknown.
  const outsideFundBill = (item: Bill) => !cycleIds.has(occurrenceId(item.id, item.nextDue));
  const commitmentSources = reservedRequired !== null
    ? [...dueSoon.filter(outsideFundBill), ...manuallyHeld.filter(outsideFundBill)]
    : [...cycleBills, ...dueSoon, ...manuallyHeld];
  const byOccurrence = new Map<string, Bill>();
  for (const occurrence of commitmentSources) {
    byOccurrence.set(occurrenceId(occurrence.id, occurrence.nextDue), occurrence);
  }
  const markedBills = [...byOccurrence.values()].sort(
    (a, b) => a.nextDue.localeCompare(b.nextDue) || a.id.localeCompare(b.id),
  );
  const amountsKnown = markedBills.every((bill) => Number.isFinite(billAmount(bill)));
  const rawLeftover = leftover !== null && Number.isFinite(leftover)
    ? Math.max(0, leftover) : null;
  const known = currency === "MNT" && rawLeftover !== null && amountsKnown;
  const markedTotal = amountsKnown
    ? markedBills.reduce((sum, bill) => sum + Math.max(0, billAmount(bill)), 0)
    : null;
  const reservedFunded = reservedRequired === null || !known
    ? null : Math.min(rawLeftover, reservedRequired);
  const reservedShortfall = reservedRequired === null || reservedFunded === null
    ? null : Math.max(0, reservedRequired - reservedFunded);
  const additionalCommitments = markedTotal === null || reservedRequired === null
    ? null : markedTotal;
  // The priced cycle hold is already out of the planning balance. Commitments
  // are only the occurrences that hold does not cover, subtracted once.
  const outsideFund = markedTotal;
  const drawnPayments = validCycle
    ? data.payments.filter((payment) => {
        const source = data.bills.find((item) => item.id === payment.billId);
        return source?.essential === true
          && payment.paidOn >= validCycle.startDate
          && payment.paidOn <= validCycle.endDate;
      })
    : [];
  const drawn = !validCycle
    ? null
    : drawnPayments.reduce((sum, payment) => sum + Math.max(0, payment.amount), 0);
  const reservedStatus: ReservedFundStatus = !validCycle
    ? "no_cycle" : cycleAmountsKnown ? "active" : "incomplete";
  const spendableAfterBills = !known || outsideFund === null
    ? null : Math.max(0, rawLeftover - outsideFund);
  const shortfall = !known || outsideFund === null
    ? null : Math.max(0, outsideFund - rawLeftover);
  const trustedPlan = Number.isFinite(dailyPlan) && (dailyPlan ?? 0) > 0
    ? Math.max(0, dailyPlan!) : null;
  const fundingKnown = !!funding && validDate(funding.endDate) && Number.isFinite(funding.remaining);
  const fundingDays = fundingKnown ? Math.max(0, daysUntil(funding!.endDate, today)) : null;
  const recoveryDeficit = Math.max(0, funding?.recoveryDeficit ?? 0);
  const zeroSpendDays = shortfall && trustedPlan
    ? Math.ceil((shortfall + recoveryDeficit) / trustedPlan) : shortfall === 0 ? 0 : null;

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
      : trustedPlan ? Math.ceil((cumulativeShortfall + recoveryDeficit) / trustedPlan) : null;
    const until = daysUntil(bill.nextDue, today);
    const coverage: CoverageState = allocated === null ? "unknown"
      : allocated >= amount ? "covered" : allocated > 0 ? "partial" : "shortfall";
    return {
      id: bill.id, occurrenceId: occurrenceId(bill.id, bill.nextDue), name: bill.name.slice(0, 100), amount,
      nextDue: bill.nextDue, daysUntil: until, allocated,
      shortfall: itemShortfall, zeroSpendDays: itemZeroSpendDays,
      achievableByDue: itemShortfall === null ? null
        : cumulativeShortfall === 0 ? true
        : until <= 0 ? false
        : itemZeroSpendDays === null || fundingDays === null ? null
        : itemZeroSpendDays <= Math.min(until, fundingDays) &&
          cumulativeShortfall + (rawLeftover ?? 0) <= Math.max(0, funding!.remaining),
      coverage,
      essential: bill.essential === true,
      inReservedFund: cycleIds.has(occurrenceId(bill.id, bill.nextDue)),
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
    dueSoonTotal, dueSoonCount, overdueCount,
    marked, markedCount: marked.length, markedTotal, rawLeftover,
    spendableAfterBills, shortfall, zeroSpendDays, dailyPlan: trustedPlan,
    fundingEnd: fundingKnown ? funding!.endDate : null, fundingDays,
    reservedFund: {
      status: reservedStatus,
      cycleStart: validCycle?.startDate ?? null,
      cycleEnd: validCycle?.endDate ?? null,
      occurrenceCount: cycleBills.length,
      required: reservedRequired,
      funded: reservedFunded,
      shortfall: reservedShortfall,
      drawn,
      additionalCommitments,
    },
    // Compatibility aliases for older clients during rollout.
    leftover: rawLeftover, safeToSpend: spendableAfterBills,
  };
}

export type BillAdvice = ReturnType<typeof billAdvice>;
