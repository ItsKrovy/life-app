import { convert, fxStatus } from "@/lib/fx/calculations";
import type { ExchangeRate, FxDailyChange } from "@/lib/fx/types";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE, nowInTimeZone } from "@/lib/timezone";
import type { SubscriptionsData } from "./types";

export type BillRates = {
  retrievedAt: string;
  rates: ExchangeRate[];
  dailyChanges: FxDailyChange[];
  incomeRate: ExchangeRate | null;
};

export function billRatesAreFresh(cached: BillRates, now: Date): boolean {
  const saved = new Date(cached.retrievedAt);
  const today = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  if (calendarDateInTimeZone(DEFAULT_TIME_ZONE, saved) !== today) return false;
  // A lookup before the morning cron may still have yesterday's rates.
  return nowInTimeZone(DEFAULT_TIME_ZONE, now).getHours() < 9 ||
    nowInTimeZone(DEFAULT_TIME_ZONE, saved).getHours() >= 9 ||
    cached.rates.some((rate) => rate.baseCurrency === "USD" && rate.rateDate === today);
}

export function billCurrencies(data: SubscriptionsData) {
  return [...new Set(["USD", ...data.bills.map((bill) => bill.currency ?? "MNT")])]
    .filter((currency) => currency !== "MNT");
}

export function applyBillRates(
  data: SubscriptionsData, saved: BillRates, today = calendarDateInTimeZone(),
): SubscriptionsData {
  const requested = billCurrencies(data);
  const rates = saved.rates.filter((rate) => requested.includes(rate.baseCurrency));
  const sameDay = calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(saved.retrievedAt)) === today;
  return {
    ...data,
    fxStatus: {
      ...fxStatus(rates, requested, today),
      dailyChanges: sameDay ? saved.dailyChanges.filter((change) => requested.includes(change.currency)) : [],
      rates,
      incomeRate: saved.incomeRate,
    },
    bills: data.bills.map((bill) => {
      const rate = rates.find((entry) => entry.baseCurrency === bill.currency);
      try {
        return { ...bill, conversion: rate ? convert(bill.amount, rate) : undefined };
      } catch {
        return { ...bill, conversion: undefined };
      }
    }),
  };
}
