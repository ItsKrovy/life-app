import { useSyncExternalStore } from "react";
import { fxStatus } from "@/lib/fx/calculations";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { salaryIncomeRate } from "./salary-income-rate";

export function useSalaryRate() {
  const subscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(subscriptions);
  const exchangeRate = data.fxStatus?.incomeRate;
  const incomeRate = salaryIncomeRate(exchangeRate);
  const label = incomeRate && exchangeRate
    ? `TDB-ны бэлэн бус авах ханш · $1 = ₮${incomeRate.rate.toLocaleString("en-US")} · ${incomeRate.date}${fxStatus([exchangeRate], ["USD"]).isStale ? " · Сүүлийн хадгалагдсан түвшин (хэрэглээгүй)" : ""}`
    : isLoading ? "Орлогын солилцооны ханшийг ачаалал…" : "USD бэлэн бус худалдан авалтын ханш байхгүй.";
  return { incomeRate, label };
}
