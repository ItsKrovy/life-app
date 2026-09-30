import { format, isValid, parseISO, subDays } from "date-fns";
import type { ExchangeRate, FxDailyChange } from "./types";

export const FX_RETENTION_DAYS = 7;

/** Keep the cutoff date itself; only rows strictly older than it are removed. */
export function exchangeRateRetentionCutoff(
  calendarDate: string,
  retentionDays = FX_RETENTION_DAYS,
): string {
  const parsed = parseISO(calendarDate);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(calendarDate) ||
    !isValid(parsed) ||
    !Number.isInteger(retentionDays) ||
    retentionDays < 1
  ) {
    throw new Error("Invalid exchange-rate retention settings");
  }
  return format(subDays(parsed, retentionDays), "yyyy-MM-dd");
}

export function calculateDailyRateChanges(
  rates: ExchangeRate[],
  calendarDate: string,
  currencies: string[],
): FxDailyChange[] {
  const previousDate = exchangeRateRetentionCutoff(calendarDate, 1);
  return currencies.flatMap((currency) => {
    const current = rates.find(
      (rate) =>
        rate.baseCurrency === currency && rate.rateDate === calendarDate,
    );
    const previous = rates.find(
      (rate) =>
        rate.baseCurrency === currency && rate.rateDate === previousDate,
    );
    if (!current || !previous) return [];
    const difference = Number(
      (Number(current.rate) - Number(previous.rate)).toFixed(6),
    );
    if (!Number.isFinite(difference) || difference === 0) return [];
    return [
      {
        currency,
        direction: difference > 0 ? ("up" as const) : ("down" as const),
        amount: Math.abs(difference),
      },
    ];
  });
}
