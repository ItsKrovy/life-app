"use client";

import { format } from "date-fns";
import { useSyncExternalStore } from "react";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { formatMoney } from "@/modules/spend/lib/format";
import { survivalWithBillHold } from "@/modules/spend/lib/bill-hold";
import { totalOnDate } from "@/modules/spend/lib/stats";
import { spendStore } from "@/modules/spend/lib/store";
import { DEFAULT_PAYDAY, isTrackingEnabled } from "@/modules/spend/types";

export function SpendWidget() {
  const data = useSyncExternalStore(
    spendStore.subscribe,
    spendStore.get,
    spendStore.getServer
  );
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data: subscriptions } = useEstimates(rawSubscriptions);
  const now = new Date();
  const today = totalOnDate(data.expenses, now);
  const survival = survivalWithBillHold(
    data.revenue ?? { payday: DEFAULT_PAYDAY, entries: [] },
    data.expenses,
    now,
    subscriptions,
  );
  const currency = data.settings.currency ?? "MNT";

  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">
        {formatMoney(today, currency)}
      </p>
      <p className="text-xs text-muted-foreground">spent {format(now, "MMM d")}</p>
      {!isTrackingEnabled(data.settings) && (
        <p className="text-xs text-amber-400">tracking off</p>
      )}
      {survival.status === "active" && (
        <p className="text-xs text-muted-foreground">
          {survival.daysLeft} day{survival.daysLeft === 1 ? "" : "s"} left ·{" "}
          {formatMoney(survival.dailySurvival, currency)}/day
        </p>
      )}
    </div>
  );
}
