import { scheduleQuarterHours } from "@/lib/quarter-hour";
import { refreshDocuments } from "@/lib/sync-registry";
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
    // Keep the last observation; opening/focusing the page is not a probe.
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
        if (!cancelled) setStatus({ blob: null, supabase: null, coordinator: null,
          reasons: { blob: "Status request failed. Check your connection and sign-in session.",
            supabase: "Status request failed. Check your connection and sign-in session.",
            coordinator: "Status request failed. Check your connection and sign-in session." } });
      } finally { pending = false; }
    };
    if (refresh > 0) void check();
    const stopSchedule = scheduleQuarterHours(() => { void check(); });
    return () => {
      cancelled = true;
      stopSchedule();
    };
  }, [online, refresh]);

  const reasonFor = (key: typeof services[number][0]) => {
    if (!online) return "This device is offline; service reachability cannot be checked.";
    if (!status) return "Next check at the quarter-hour. Click to check now.";
    if (status.reasons?.[key]) return status.reasons[key];
    const service = status[key];
    if (!service) return "No health result was returned.";
    if (!service.configured) return "Service credentials or endpoint are not configured.";
    return service.connected ? "The latest health check succeeded."
      : "The health check failed. The service may be unavailable or its credentials may be invalid.";
  };

  return (
    <button
      type="button"
      title="Storage connection status. Click to read the database now and retry pending sync."
      onClick={() => {
        if (!online) return;
        retryPendingSync();
        void refreshDocuments();
        setRefresh((value) => value + 1);
      }}
      className="flex flex-col gap-0.5 rounded-lg border border-current/15 px-2 py-1 text-[10px] sm:flex-row sm:items-center sm:gap-3 sm:px-2.5 sm:text-[11px]"
    >
      {services.map(([key, name]) => {
        const service = status?.[key];
        const label = !online ? "Offline" : !status ? "Not checked" : !service ? "Unknown"
          : !service.configured ? "Not configured" : service.connected ? "Online" : "Offline";
        return (
          <span key={key} title={reasonFor(key)} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full",
              label === "Online" ? "bg-emerald-500" : label === "Offline" ? "bg-red-400"
                : "bg-zinc-400")} />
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
