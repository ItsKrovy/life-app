import type { ReactNode } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { spendStore } from "@/modules/spend/lib/store";
import { summaryStore } from "@/modules/spend/lib/summary-store";
import { actionLogStore } from "@/modules/spend/lib/action-log-store";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { subscribeStorageInfo, getStorageInfo, getServerStorageInfo, refreshCloudSync } from "@/modules/savings/lib/planner-store";

const savingsSource = {
  subscribeStorage: subscribeStorageInfo,
  getStorage: getStorageInfo,
  getServerStorage: getServerStorageInfo,
  refresh: refreshCloudSync,
};

export function ModuleDataBoundary({ module, segment, compact, children }: {
  module: string;
  segment?: string;
  compact?: boolean;
  children: ReactNode;
}) {
  const source = module === "spend" ? spendStore : module === "savings" ? savingsSource : module === "subscriptions" ? subscriptionsStore : null;
  if (!source) return children;
  const secondary = module === "spend" && segment === "summary" ? summaryStore : module === "spend" && segment === "logs" ? actionLogStore : null;
  return <DataBoundary source={source} label={`Loading ${module === "subscriptions" ? "bills" : module}…`} compact={compact}>
    {secondary ? <DataBoundary source={secondary} label={`Loading ${segment}…`}>{children}</DataBoundary> : children}
  </DataBoundary>;
}
