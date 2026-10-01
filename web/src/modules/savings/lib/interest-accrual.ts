import {
  addDays,
  endOfMonth,
  format,
  isAfter,
  isBefore,
  parseISO,
  startOfMonth,
} from "date-fns";
import type {
  DepositLogEntry,
  InterestBaseline,
  PlannerSettings,
} from "./defaults";
import { netAfterTax, round2 } from "./calc";

export type DailyAccrual = {
  date: string;
  balance: number;
  annualRate: number;
  grossInterest: number;
};

export type MonthlyAccrual = {
  month: string;
  throughDate: string;
  complete: boolean;
  unknownReason?: string;
  baseline?: InterestBaseline;
  calculatedFrom?: string;
  daysCalculated: number;
  grossAccrued: number | null;
  estimatedTax: number | null;
  netAccrued: number | null;
  projectedGross: number | null;
  projectedTax: number | null;
  projectedNet: number | null;
  creditedNet: number;
  creditedDate?: string;
  daily: DailyAccrual[];
};

const asDate = (value: string) => parseISO(`${value.slice(0, 10)}T12:00:00`);
const iso = (date: Date) => format(date, "yyyy-MM-dd");

function effectiveDate(row: DepositLogEntry): string {
  return (row.valueDate ?? row.date).slice(0, 10);
}

function rateOn(settings: PlannerSettings, date: string): number {
  const changes = settings.interestRateHistory
    .filter((row) => row.effectiveDate <= date)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  return changes.at(-1)?.annualRate ?? settings.annualRate;
}

function dailyGross(
  balance: number,
  annualRate: number,
  settings: PlannerSettings,
): number {
  const raw = (balance * (annualRate / 100)) / settings.interestAccrualRules.dayCountBasis;
  return settings.interestAccrualRules.roundDaily ? round2(raw) : raw;
}

function grossFromBaseline(
  baseline: InterestBaseline | undefined,
  taxRate: number,
): number {
  if (!baseline) return 0;
  if (baseline.kind === "gross") return baseline.amount;
  const keep = 1 - taxRate / 100;
  return keep > 0 ? round2(baseline.amount / keep) : baseline.amount;
}

/**
 * Reconstruct principal from a confirmed opening balance and dated real ledger
 * entries. Forecast scenarios and unconfirmed accrued interest are intentionally
 * excluded.
 */
export function calculateMonthlyAccrual(
  settings: PlannerSettings,
  month: string,
  asOf: string,
): MonthlyAccrual {
  const monthStart = startOfMonth(asDate(`${month}-01`));
  const monthEnd = endOfMonth(monthStart);
  const today = asDate(asOf);
  const through = isBefore(today, monthEnd) ? today : monthEnd;
  const includedThrough = settings.interestAccrualRules.includeToday || isAfter(today, monthEnd)
    ? through
    : addDays(through, -1);
  const baseline = settings.interestBaselines
    .filter((row) => row.month === month && row.accruedThrough <= iso(includedThrough))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .at(-1);
  const opening = settings.accrualOpeningBalance;
  const credits = settings.depositHistory.filter(
    (row) => row.reminderKind === "interest" && row.earningMonth === month && row.amount > 0,
  );
  const creditedNet = round2(credits.reduce((sum, row) => sum + row.amount, 0));
  const creditedDate = credits
    .map(effectiveDate)
    .sort()
    .at(-1);

  if (!opening || isAfter(asDate(opening.effectiveDate), includedThrough)) {
    return {
      month,
      throughDate: iso(includedThrough),
      complete: false,
      unknownReason: opening
        ? `Confirmed opening balance begins ${opening.effectiveDate}.`
        : "Set a confirmed opening balance and effective date to calculate historical interest.",
      baseline,
      daysCalculated: 0,
      grossAccrued: baseline ? grossFromBaseline(baseline, settings.taxRate) : isBefore(includedThrough, monthStart) ? 0 : null,
      estimatedTax: baseline ? round2(grossFromBaseline(baseline, settings.taxRate) - (baseline.kind === "net" ? baseline.amount : netAfterTax(baseline.amount, settings.taxRate))) : isBefore(includedThrough, monthStart) ? 0 : null,
      netAccrued: baseline ? (baseline.kind === "net" ? baseline.amount : netAfterTax(baseline.amount, settings.taxRate)) : isBefore(includedThrough, monthStart) ? 0 : null,
      projectedGross: null,
      projectedTax: null,
      projectedNet: null,
      creditedNet,
      creditedDate,
      daily: [],
    };
  }

  const rows = settings.depositHistory
    .filter((row) => !row.note?.startsWith("Skipped ·"))
    .map((row) => ({ ...row, effective: effectiveDate(row) }))
    .filter((row) => row.effective >= opening.effectiveDate)
    .sort((a, b) => a.effective.localeCompare(b.effective));
  let balance = round2(opening.amount);
  let cursor = asDate(opening.effectiveDate);
  const accrualStart = baseline
    ? addDays(asDate(baseline.accruedThrough), 1)
    : monthStart;
  const firstCalculated = isAfter(accrualStart, monthStart) ? accrualStart : monthStart;
  const daily: DailyAccrual[] = [];
  let calculatedGross = 0;

  while (!isAfter(cursor, monthEnd)) {
    const date = iso(cursor);
    const appliesToday = settings.interestAccrualRules.transactionEligibleSameDay;
    if (appliesToday) {
      for (const row of rows.filter((item) => item.effective === date)) balance = round2(balance + row.amount);
    }
    if (!isBefore(cursor, firstCalculated) && !isAfter(cursor, includedThrough)) {
      const annualRate = rateOn(settings, date);
      const grossInterest = dailyGross(balance, annualRate, settings);
      calculatedGross += grossInterest;
      daily.push({ date, balance, annualRate, grossInterest: round2(grossInterest) });
    }
    if (!appliesToday) {
      for (const row of rows.filter((item) => item.effective === date)) balance = round2(balance + row.amount);
    }
    cursor = addDays(cursor, 1);
  }

  const baselineGross = grossFromBaseline(baseline, settings.taxRate);
  const grossAccrued = round2(baselineGross + calculatedGross);
  const netAccrued = baseline?.kind === "net"
    ? round2(baseline.amount + netAfterTax(round2(calculatedGross), settings.taxRate))
    : netAfterTax(grossAccrued, settings.taxRate);
  const estimatedTax = round2(grossAccrued - netAccrued);

  // Forecast only unelapsed days and assume the last reconstructed principal
  // and rate remain unchanged. No planned transfer enters this balance.
  let projectedAdditionalGross = 0;
  let forecastCursor = addDays(includedThrough, 1);
  while (!isAfter(forecastCursor, monthEnd)) {
    const date = iso(forecastCursor);
    for (const row of rows.filter((item) => item.effective === date)) balance = round2(balance + row.amount);
    projectedAdditionalGross += dailyGross(balance, rateOn(settings, date), settings);
    forecastCursor = addDays(forecastCursor, 1);
  }
  const projectedGross = round2(grossAccrued + projectedAdditionalGross);
  const projectedNet = baseline?.kind === "net"
    ? round2(netAccrued + netAfterTax(round2(projectedAdditionalGross), settings.taxRate))
    : netAfterTax(projectedGross, settings.taxRate);

  return {
    month,
    throughDate: iso(includedThrough),
    complete: !isAfter(monthStart, asDate(opening.effectiveDate)),
    unknownReason: isAfter(monthStart, asDate(opening.effectiveDate))
      ? `Partial estimate from confirmed balance on ${opening.effectiveDate}.`
      : undefined,
    baseline,
    calculatedFrom: daily[0]?.date,
    daysCalculated: daily.length,
    grossAccrued,
    estimatedTax,
    netAccrued,
    projectedGross,
    projectedTax: round2(projectedGross - projectedNet),
    projectedNet,
    creditedNet,
    creditedDate,
    daily,
  };
}
