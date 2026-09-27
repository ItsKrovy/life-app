import { useEffect, useState, useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { getStorageStatus, type StorageStatus } from "@/lib/blob.functions";
import {
  getOnlineSnapshot, getServerOnlineSnapshot, retryPendingSync, subscribeOnline,
} from "@/lib/offline";
import { getConflicts, getServerConflicts, subscribeConflicts } from "@/lib/sync-conflict";
import { cn } from "@/lib/utils";

const services = [["blob", "Blob"], ["supabase", "Supabase"], ["coordinator", "Coordinator"]] as const;

export function StorageIndicator() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [refresh, setRefresh] = useState(0);
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getServerOnlineSnapshot);
  const conflicts = useSyncExternalStore(subscribeConflicts, getConflicts, getServerConflicts);

  useEffect(() => {
    setStatus(null);
    if (!online) return;
    let cancelled = false;
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await getStorageStatus();
        if (!cancelled) setStatus(next);
      } catch {
        if (!cancelled) setStatus({ blob: null, supabase: null, coordinator: null });
      } finally { pending = false; }
    };
    void check();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check();
    }, 60_000);
    const onFocus = () => { void check(); };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [online, refresh]);

  return (
    <button
      type="button"
      title="Storage connection status. Click to check again and retry pending sync."
      onClick={() => {
        if (!online) return;
        retryPendingSync();
        setRefresh((value) => value + 1);
      }}
      className="flex flex-col gap-0.5 rounded-lg border border-current/15 px-2 py-1 text-[10px] sm:flex-row sm:items-center sm:gap-3 sm:px-2.5 sm:text-[11px]"
    >
      {services.map(([key, name]) => {
        const service = status?.[key];
        const label = !online ? "Offline" : !status ? "Checking…" : !service ? "Unknown"
          : !service.configured ? "Not configured" : service.connected ? "Online" : "Offline";
        return (
          <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full",
              label === "Online" ? "bg-emerald-500" : label === "Offline" ? "bg-red-400"
                : label === "Checking…" ? "animate-pulse bg-sky-400" : "bg-zinc-400")} />
            <span>{name}: <span className="text-muted-foreground">{label}</span></span>
          </span>
        );
      })}
      {conflicts.length > 0 && (
        <span className="inline-flex items-center gap-1 text-amber-500"
          title={`${conflicts.map((item) => item.title).join(", ")}: this device and the cloud differ`}>
          <TriangleAlert className="h-3.5 w-3.5" /> Choose copy
        </span>
      )}
    </button>
  );
}
