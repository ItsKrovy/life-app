"use client";

import { useSyncExternalStore } from "react";
import { formatMNT } from "@/lib/format";
import { CopyAccountNumber } from "@/modules/savings/components/account-number";
import {
  getPlannerSnapshot,
  getServerPlannerSnapshot,
  subscribePlanner,
} from "@/modules/savings/lib/planner-store";

export function SavingsWidget() {
  const settings = useSyncExternalStore(
    subscribePlanner,
    getPlannerSnapshot,
    getServerPlannerSnapshot
  );

  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">
        {formatMNT(settings.balance)}
      </p>
      <p className="text-xs text-muted-foreground">
        {settings.monthlyRate.toFixed(2)}% / mo · {settings.termMonths}-month
        compound
      </p>
      {settings.accountNumber.trim() ? (
        <CopyAccountNumber
          accountNumber={settings.accountNumber}
          compact
          stopLinkNavigation
        />
      ) : null}
    </div>
  );
}
