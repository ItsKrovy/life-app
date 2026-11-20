import { useSyncExternalStore } from "react";
import { fxStatus } from "@/lib/fx/calculations";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import type { SalaryRate } from "./salary";

export function useSalaryRate() {
  const subscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(subscriptions);
  const exchangeRate = data.fxStatus?.incomeRate;
  const rate = Number(exchangeRate?.rate);
  const incomeRate: SalaryRate | null = exchangeRate?.rateType === "non_cash_buy" &&
    exchangeRate.baseCurrency === "USD" && exchangeRate.quoteCurrency === "MNT" &&
    Number.isFinite(rate) && rate > 0
    ? { rate, date: exchangeRate.rateDate }
    : null;
  const label = incomeRate && exchangeRate
    ? `TDB non-cash buy · $1 = ₮${rate.toLocaleString("en-US")} · ${incomeRate.date}${fxStatus([exchangeRate], ["USD"]).isStale ? " · Last saved rate (stale)" : ""}`
    : isLoading ? "Loading the income exchange rate…" : "USD non-cash buy rate unavailable.";
  return { incomeRate, label };
}
