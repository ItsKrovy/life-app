import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "../timezone";
import type { Conversion, ExchangeRate, FxStatus } from "./types";

// Decimal multiplication in integer space; round half up to two monetary decimals.
export function convert(amount: number, rate: ExchangeRate): Conversion {
  const input = String(amount);
  if (!/^\d+(\.\d+)?$/.test(input) || !/^\d+(\.\d+)?$/.test(rate.rate))
    throw new Error("Invalid money value");
  const [a, af = ""] = input.split(".");
  const [r, rf = ""] = rate.rate.split(".");
  const divisor = 10n ** BigInt(af.length + rf.length);
  const cents =
    (BigInt(a + af) * BigInt(r + rf) * 100n + divisor / 2n) / divisor;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Amount too large");
  return {
    originalAmount: amount,
    originalCurrency: rate.baseCurrency,
    convertedAmount: Number(cents) / 100,
    convertedCurrency: "MNT",
    exchangeRate: rate.rate,
    exchangeRateDate: rate.rateDate,
    exchangeRateProvider: rate.provider,
    exchangeRateType: rate.rateType,
  };
}
export function fxStatus(
  rates: ExchangeRate[],
  requested: string[],
  now: Date | string = new Date(),
): FxStatus {
  const used = requested.map((c) => rates.find((r) => r.baseCurrency === c));
  const last =
    used.length && used.every(Boolean)
      ? used.map((r) => r!.fetchedAt).sort()[0]
      : null;
  const today = typeof now === "string" ? now : calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  const oldestDate = used
    .filter(Boolean)
    .map((r) => r!.rateDate)
    .sort()[0];
  const staleDays = last
    ? Math.max(
        0,
        Math.round(
          (Date.parse(today) -
            Date.parse(
              calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(last)),
            )) /
            86400000,
        ),
        Math.round((Date.parse(today) - Date.parse(oldestDate)) / 86400000),
      )
    : 0;
  return {
    lastSuccessfulRefreshAt: last,
    staleDays,
    isStale: !last || staleDays > 0,
  };
}
