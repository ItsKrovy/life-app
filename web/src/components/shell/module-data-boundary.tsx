import type { ReactNode } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { spendStore } from "@/modules/spend/lib/store";
import { notesStore } from "@/modules/notes/lib/store";
import { movieStore } from "@/modules/movies/lib/store";
import { fastingStore } from "@/modules/fasting/lib/store";
import { gamingStore } from "@/modules/gaming/lib/store";
import { summaryStore } from "@/modules/spend/lib/summary-store";
import { actionLogStore } from "@/modules/spend/lib/action-log-store";
import { salaryLogStore } from "@/modules/spend/lib/salary-log-store";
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
  if (module === "spend" && segment === "salary-logs") {
    return <DataBoundary source={salaryLogStore} label="Цалингийн бүртгэл ачаалж байна…" layout="list">{children}</DataBoundary>;
  }
  const source = module === "spend" ? spendStore : module === "savings" ? savingsSource : module === "subscriptions" ? subscriptionsStore : module === "notes" ? notesStore : module === "movies" ? movieStore : module === "fasting" ? fastingStore : module === "gaming" ? gamingStore : null;
  if (!source) return children;
  const secondary = module === "spend" && segment === "summary" ? summaryStore : module === "spend" && segment === "logs" ? actionLogStore : null;
  return <DataBoundary source={source} label={`Ачаалж байна ${module === "subscriptions" ? "төлбөрүүд" : module}…`} compact={compact} layout={module === "notes" ? "editor" : module === "movies" ? "posters" : module === "subscriptions" || segment === "transactions" || segment === "logs" ? "list" : "dashboard"}>
    {secondary ? <DataBoundary source={secondary} label={`Ачаалж байна ${segment}…`}>{children}</DataBoundary> : children}
  </DataBoundary>;
}
