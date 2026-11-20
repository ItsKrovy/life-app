import {
  exchangeRateService,
  incomeExchangeRateService,
  loadDailyExchangeRateChanges,
} from "@/lib/fx/repository";
import { convert, fxStatus } from "@/lib/fx/calculations";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import type { SubscriptionsData } from "./types";
export async function projectSubscriptions(
  data: SubscriptionsData,
): Promise<SubscriptionsData> {
  const requested = [
    ...new Set(
      data.bills.map((b) => b.currency ?? "MNT").filter((c) => c !== "MNT"),
    ),
  ];
  // USD also powers the salary estimate, regardless of bill currencies.
  const statusCurrencies = [...new Set(["USD", ...requested])];
  let rates: Awaited<ReturnType<typeof exchangeRateService.rates>> = [];
  let dailyChanges: Awaited<
    ReturnType<typeof loadDailyExchangeRateChanges>
  > = [];
  try {
    rates = await exchangeRateService.rates(statusCurrencies);
    dailyChanges = await loadDailyExchangeRateChanges(
      calendarDateInTimeZone(DEFAULT_TIME_ZONE),
      statusCurrencies,
    );
  } catch (error) {
    console.error("Unable to read saved exchange rates", error);
  }
  let incomeRate;
  try {
    incomeRate = (await incomeExchangeRateService.rates(["USD"])).find((r) => r.baseCurrency === "USD");
  } catch (error) {
    console.error("Unable to read income exchange rate", error);
  }
  return {
    ...data,
    fxStatus: { ...fxStatus(rates, statusCurrencies), dailyChanges, rates, incomeRate: incomeRate ?? null },
    bills: data.bills.map((b) => {
      const rate = rates.find((r) => r.baseCurrency === b.currency);
      try {
        return { ...b, conversion: rate ? convert(b.amount, rate) : undefined };
      } catch {
        return { ...b, conversion: undefined };
      }
    }),
  };
}
