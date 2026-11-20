import { formatDistance } from "date-fns";

export const currencies = [
  "MNT",
  "USD",
  "EUR",
  "CNY",
  "RUB",
  "JPY",
  "GBP",
  "CHF",
  "KRW",
  "HKD",
  "AUD",
  "CAD",
  "SGD",
  "SEK",
  "NZD",
  "TRY",
  "THB",
  "INR",
] as const;
export const FX_PROVIDER = "tdb";
type ExchangeRateProvider = typeof FX_PROVIDER | "golomt";

export type ExchangeRate = {
  baseCurrency: string;
  quoteCurrency: "MNT";
  rate: string;
  rateType: "non_cash_sell" | "non_cash_buy";
  provider: ExchangeRateProvider;
  rateDate: string;
  fetchedAt: string;
};
export type Conversion = {
  originalAmount: number;
  originalCurrency: string;
  convertedAmount: number;
  convertedCurrency: "MNT";
  exchangeRate: string;
  exchangeRateDate: string;
  exchangeRateProvider: ExchangeRateProvider;
  exchangeRateType: "non_cash_sell" | "non_cash_buy";
};
export type FxStatus = {
  lastSuccessfulRefreshAt: string | null;
  isStale: boolean;
  staleDays: number;
  dailyChanges?: FxDailyChange[];
  rates?: ExchangeRate[];
  incomeRate?: ExchangeRate | null;
};
export type FxDailyChange = {
  currency: string;
  direction: "up" | "down";
  amount: number;
};
export function warningText(status?: FxStatus, now = new Date()): string | null {
  if (!status) return "Exchange rates · Checking last update…";
  if (!status.lastSuccessfulRefreshAt)
    return "Exchange rates unavailable. Foreign bill estimates are unavailable.";
  return status.isStale
    ? `Exchange rates · Last Updated: ${status.staleDays} day${status.staleDays === 1 ? "" : "s"} ago`
    : `Exchange rates · Last Updated: ${formatDistance(
        new Date(status.lastSuccessfulRefreshAt),
        now,
        { addSuffix: true },
      )}`;
}
