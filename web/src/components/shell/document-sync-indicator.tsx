import { useSyncExternalStore } from "react";
import { Cloud, CloudOff, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { refreshDocuments } from "@/lib/sync-registry";
import type { StorageInfo } from "@/lib/module-store";
import { spendStore } from "@/modules/spend/lib/store";
import { summaryStore } from "@/modules/spend/lib/summary-store";
import { actionLogStore } from "@/modules/spend/lib/action-log-store";
import { salaryLogStore } from "@/modules/spend/lib/salary-log-store";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { statusStore } from "@/modules/status/lib/store";
import { notesStore } from "@/modules/notes/lib/store";
import { koreanStore } from "@/modules/korean/lib/store";
import { electricityStore } from "@/modules/electricity/lib/store";
import { movieStore } from "@/modules/movies/lib/store";
import { fastingStore } from "@/modules/fasting/lib/store";
import { gamingStore } from "@/modules/gaming/lib/store";
import { financeStore } from "@/modules/finance/lib/store";
import { getStorageInfo, getServerStorageInfo, subscribeStorageInfo } from "@/modules/savings/lib/planner-store";

const sources = [
  spendStore, summaryStore, actionLogStore, salaryLogStore, subscriptionsStore, statusStore, financeStore, notesStore, koreanStore, movieStore, fastingStore, gamingStore, electricityStore,
  { getStorage: getStorageInfo, getServerStorage: getServerStorageInfo, subscribeStorage: subscribeStorageInfo },
];
function subscribe(listener: () => void) {
  const stops = sources.map(source => source.subscribeStorage(listener));
  return () => stops.forEach(stop => stop());
}
// Stable primitive snapshots avoid rerender loops across multiple stores.
const getSnapshot = () => JSON.stringify(sources.map(source => source.getStorage()));
const getServerSnapshot = () => JSON.stringify(sources.map(source => source.getServerStorage()));

export function DocumentSyncIndicator() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const states = (JSON.parse(snapshot) as StorageInfo[]).filter(state => state.cloudSyncEnabled !== false);
  const error = states.find(state => state.error)?.error;
  const status = states.some(state => state.status === "conflict") ? "conflict"
    : error || states.some(state => state.status === "error" || state.status === "not-configured") ? "error"
    : states.some(state => ["boot", "loading", "syncing"].includes(state.status)) ? "syncing"
    : states.some(state => state.status !== "synced") ? "local" : "synced";
  const label = { local: "Энэ төхөөрөмжид", syncing: "Синк хийж байна…", synced: "Үүлэнд хадгалсан",
    error: "Синк алдаатай", conflict: "Хувилбар сонгох" }[status];
  const Icon = status === "syncing" ? Loader2 : status === "synced" ? Cloud
    : status === "conflict" ? TriangleAlert : status === "error" ? CloudOff : RefreshCw;
  return (
    <div className="flex items-center gap-2 text-[10px] sm:text-[11px]" role="status" aria-live="polite">
      <span className={`sync-badge status-${status} !mb-0 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-current/15 px-2 py-1`}
        title={error ? `Өөрчлөлт энэ төхөөрөмжид хадгалагдсан. Үүлэн синк амжилтгүй болсон: ${error}` : label}>
        <Icon size={14} aria-hidden="true" className={status === "syncing" ? "animate-spin" : undefined} />
        <span className="space-sync-label">{label}</span>
      </span>
      {(status === "error" || status === "local") && (
        <button type="button" className="whitespace-nowrap underline" aria-label="Синк дахин хийх" onClick={() => void refreshDocuments(undefined, { forceChecks: true })}>Дахин</button>
      )}
    </div>
  );
}
