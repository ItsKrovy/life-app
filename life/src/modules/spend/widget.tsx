"use client";

import { format } from "date-fns";
import { useSyncExternalStore } from "react";
import { formatMoney } from "@/modules/spend/lib/format";
import { survivalSnapshot } from "@/modules/spend/lib/revenue";
import { totalOnDate } from "@/modules/spend/lib/stats";
import { spendStore } from "@/modules/spend/lib/store";
import { DEFAULT_PAYDAY, isTrackingEnabled } from "@/modules/spend/types";

export function SpendWidget() {
  const data = useSyncExternalStore(
    spendStore.subscribe,
    spendStore.get,
    spendStore.getServer
  );
  const now = new Date();
  const today = totalOnDate(data.expenses, now);
  const survival = survivalSnapshot(data.revenue ?? { payday: DEFAULT_PAYDAY, entries: [] }, data.expenses, now);
  const currency = data.settings.currency ?? "MNT";

  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold tabular-nums tracking-tight text-zinc-50">
        {formatMoney(today, currency)}
      </p>
      <p className="text-xs text-zinc-500">spent {format(now, "MMM d")}</p>
      {!isTrackingEnabled(data.settings) && (
        <p className="text-xs text-amber-400">tracking off</p>
      )}
      {survival.status === "active" && (
        <p className="text-xs text-zinc-400">
          {survival.daysLeft} day{survival.daysLeft === 1 ? "" : "s"} left ·{" "}
          {formatMoney(survival.dailySurvival, currency)}/day
        </p>
      )}
    </div>
  );
}
