import { formatDistance } from "date-fns";
import { mn } from "date-fns/locale/mn";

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
  if (!status) return "Валютын ханш · Сүүлийн шинэчлэлийг шалгаж байна…";
  if (!status.lastSuccessfulRefreshAt)
    return "Валютын ханш алга. Гадаад валютаарх төлбөрийн дүнг тооцох боломжгүй.";
  return status.isStale
    ? `Валютын ханш · Хамгийн сүүлд шинэчилсэн: ${status.staleDays} хоногийн өмнө`
    : `Валютын ханш · Хамгийн сүүлд шинэчилсэн: ${formatDistance(
        new Date(status.lastSuccessfulRefreshAt),
        now,
        { addSuffix: true, locale: mn },
      )}`;
}
