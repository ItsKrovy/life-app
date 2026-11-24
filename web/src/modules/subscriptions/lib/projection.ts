import {
  exchangeRateService,
  incomeExchangeRateService,
  loadDailyExchangeRateChanges,
} from "@/lib/fx/repository";
import { currencies } from "@/lib/fx/types";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { applyBillRates, billCurrencies, type BillRates } from "./rates";
import type { SubscriptionsData } from "./types";

export async function loadBillRates(now = new Date(), requested = ["USD"]): Promise<BillRates> {
  const today = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  const rates = await exchangeRateService.rates(requested, now);
  const [dailyChanges, incomeRates] = await Promise.all([
    loadDailyExchangeRateChanges(today, currencies.filter((currency) => currency !== "MNT")).catch((error: unknown) => {
      console.error("Unable to read daily exchange-rate changes", error);
      return [];
    }),
    incomeExchangeRateService.rates(["USD"], now).catch((error: unknown) => {
      console.error("Unable to read income exchange rate", error);
      return [];
    }),
  ]);
  return {
    retrievedAt: now.toISOString(),
    rates,
    dailyChanges,
    incomeRate: incomeRates.find((rate) => rate.baseCurrency === "USD") ?? null,
  };
}

export async function projectSubscriptions(data: SubscriptionsData): Promise<SubscriptionsData> {
  const now = new Date();
  const today = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  try {
    return applyBillRates(data, await loadBillRates(now, billCurrencies(data)), today);
  } catch (error) {
    console.error("Unable to read saved exchange rates", error);
    return applyBillRates(data, {
      retrievedAt: now.toISOString(), rates: [], dailyChanges: [], incomeRate: null,
    }, today);
  }
}
