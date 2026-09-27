import { addDays, format, parseISO } from "date-fns";
import { dailyInterest, netAfterTax, round2 } from "./calc";
import type { PlannerSettings } from "./defaults";

export type NightlyInterestResult = {
  status: "accrued" | "disabled" | "already-accrued" | "date-gap";
  accrualDate: string;
  amountAdded: number;
  accumulatedAmount?: number;
  settings: PlannerSettings;
};

function nextDate(date: string): string {
  return format(addDays(parseISO(date), 1), "yyyy-MM-dd");
}

function rateOn(settings: PlannerSettings, date: string): number {
  return settings.interestRateHistory
    .filter((row) => row.effectiveDate <= date)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
    .at(-1)?.annualRate ?? settings.annualRate;
}

function dailyGross(settings: PlannerSettings, date: string): number {
  // Keep this identical to the "Daily interest" amount shown in the dashboard.
  return dailyInterest(settings.balance, rateOn(settings, date));
}

/** The midnight job records the bank day that just finished. */
export function completedBankDate(calendarDate: string): string {
  return format(addDays(parseISO(calendarDate), -1), "yyyy-MM-dd");
}

/**
 * Persist one completed day's interest into the running bank accumulator.
 * accruedThrough is both the covered-through date and the idempotency key.
 */
export function accrueNightlyInterest(
  settings: PlannerSettings,
  accrualDate: string,
  updatedAt: string,
): NightlyInterestResult {
  const latest = [...settings.interestBaselines]
    .sort((a, b) => a.accruedThrough.localeCompare(b.accruedThrough))
    .at(-1);
  if (!latest) {
    return { status: "disabled", accrualDate, amountAdded: 0, settings };
  }
  if (latest.accruedThrough >= accrualDate) {
    return { status: "already-accrued", accrualDate, amountAdded: 0, settings };
  }
  if (nextDate(latest.accruedThrough) !== accrualDate) {
    return { status: "date-gap", accrualDate, amountAdded: 0, settings };
  }

  const month = accrualDate.slice(0, 7);
  const current = settings.interestBaselines
    .filter((row) => row.month === month)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    .at(-1);
  const kind = current?.kind ?? latest.kind;
  const gross = dailyGross(settings, accrualDate);
  const amountAdded = kind === "net"
    ? netAfterTax(round2(gross), settings.taxRate)
    : round2(gross);
  const accumulatedAmount = round2((current?.amount ?? 0) + amountAdded);
  const baseline = {
    month,
    amount: accumulatedAmount,
    kind,
    accruedThrough: accrualDate,
    updatedAt,
  };

  return {
    status: "accrued",
    accrualDate,
    amountAdded,
    accumulatedAmount,
    settings: {
      ...settings,
      interestBaselines: [
        ...settings.interestBaselines.filter((row) => row.month !== month),
        baseline,
      ],
    },
  };
}
