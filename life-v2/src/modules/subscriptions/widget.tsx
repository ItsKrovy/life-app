import { DataLoading } from "@/components/ui/data-loading";
import { useSyncExternalStore } from "react";
import { useEstimates } from "./lib/use-estimates";
import { estimateLabel, monthlyCost } from "./lib/calc";
import { formatPeriod, servicePeriod } from "./lib/period";
import { subscriptionsStore } from "./lib/store";
export function SubscriptionsWidget() {
  const rawData = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(rawData);
  const active = data.bills.filter((b) => !b.paused);
  const next = [...active].sort((a, b) =>
    a.nextDue.localeCompare(b.nextDue),
  )[0];
  const period = next ? servicePeriod(next) : null;
  if (isLoading) return <DataLoading label="Loading bill estimates…" compact />;
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold text-zinc-50">
        {estimateLabel(monthlyCost(active))}
        <span className="text-xs font-normal text-zinc-500"> / month</span>
      </p>
      <p className="text-xs text-zinc-500">
        {next
          ? `Next unpaid: ${next.name} · ${next.nextDue}${period ? ` · covers ${formatPeriod(period.start, period.end)}` : ""}`
          : "Add your electricity, internet, and everyday subscriptions."}
      </p>
    </div>
  );
}
