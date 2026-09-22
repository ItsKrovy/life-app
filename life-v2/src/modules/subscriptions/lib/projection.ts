import { exchangeRateService } from "@/lib/fx/repository";
import { convert, fxStatus } from "@/lib/fx/service";
import type { SubscriptionsData } from "./types";
export async function projectSubscriptions(
  data: SubscriptionsData,
): Promise<SubscriptionsData> {
  const requested = [
    ...new Set(
      data.bills.map((b) => b.currency ?? "MNT").filter((c) => c !== "MNT"),
    ),
  ];
  // Keep the global FX status visible even when every current bill is in MNT.
  const statusCurrencies = requested.length ? requested : ["USD"];
  let rates: Awaited<ReturnType<typeof exchangeRateService.rates>> = [];
  try {
    rates = await exchangeRateService.rates(statusCurrencies);
  } catch (error) {
    console.error("Unable to read saved exchange rates", error);
  }
  return {
    ...data,
    fxStatus: fxStatus(rates, statusCurrencies),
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
