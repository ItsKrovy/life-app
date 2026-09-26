import { DataLoading } from "@/components/ui/data-loading";
import { useSyncExternalStore } from "react";
import { useEstimates } from "./lib/use-estimates";
import { estimateLabel, monthlyCost, unpaidSchedules } from "./lib/calc";
import { formatPeriod, servicePeriod } from "./lib/period";
import { subscriptionsStore } from "./lib/store";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { buildSpendView } from "@/modules/spend/lib/mobile-snapshot";
import { formatMNT } from "@/lib/format";
export function SubscriptionsWidget() {
  const rawData = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(rawData);
  const { data: spendData } = useAppData();
  const active = data.bills.filter((b) => !b.paused);
  const next = unpaidSchedules(data)[0];
  const period = next ? servicePeriod(next) : null;
  const reserved = spendData
    ? buildSpendView(spendData, new Date(), data).billAdvice?.reservedFund
    : null;
  if (isLoading) return <DataLoading label="Loading bill estimates…" compact />;
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold text-zinc-50">
        {estimateLabel(monthlyCost(active))}
        <span className="text-xs font-normal text-zinc-500"> / month</span>
      </p>
      <p className="text-xs text-zinc-500">
        {reserved?.required != null
          ? `Reserved Fund: ${formatMNT(reserved.required)} required${reserved.funded === null ? " · funding unavailable" : ` · ${formatMNT(reserved.funded)} funded`}. `
          : reserved?.status === "no_cycle"
            ? "Reserved Fund starts with a financial cycle. "
            : ""}
        {next
          ? `Next unpaid: ${next.name} · ${next.nextDue}${period ? ` · covers ${formatPeriod(period.start, period.end)}` : ""}`
          : "Add your electricity, internet, and everyday subscriptions."}
      </p>
    </div>
  );
}
