import { useSyncExternalStore } from "react";
import { formatMNT } from "@/lib/format";
import { subscriptionsStore } from "./lib/store";
import { monthlyCost } from "./lib/calc";
export function SubscriptionsWidget() {
  const data = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const active = data.bills.filter((b) => !b.paused);
  const next = [...active].sort((a, b) =>
    a.nextDue.localeCompare(b.nextDue),
  )[0];
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold text-zinc-50">
        {formatMNT(monthlyCost(active))}
        <span className="text-xs font-normal text-zinc-500"> / month</span>
      </p>
      <p className="text-xs text-zinc-500">
        {next
          ? `Next unpaid: ${next.name} · ${next.nextDue}`
          : "Add your electricity, internet, and everyday subscriptions."}
      </p>
    </div>
  );
}
