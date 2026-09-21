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
  if (!requested.length) return data;
  let rates: Awaited<ReturnType<typeof exchangeRateService.rates>> = [];
  try {
    rates = await exchangeRateService.rates(requested);
  } catch (error) {
    console.error("Unable to read saved exchange rates", error);
  }
  return {
    ...data,
    fxStatus: fxStatus(rates, requested),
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
