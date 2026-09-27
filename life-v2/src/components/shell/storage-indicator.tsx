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
        if (!cancelled) setStatus({ blob: null, supabase: null, coordinator: null,
          reasons: { blob: "Status request failed. Check your connection and sign-in session.",
            supabase: "Status request failed. Check your connection and sign-in session.",
            coordinator: "Status request failed. Check your connection and sign-in session." } });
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

  const reasonFor = (key: typeof services[number][0]) => {
    if (!online) return "This device is offline; service reachability cannot be checked.";
    if (!status) return "Checking connection…";
    if (status.reasons?.[key]) return status.reasons[key];
    const service = status[key];
    if (!service) return "No health result was returned.";
    if (!service.configured) return "Service credentials or endpoint are not configured.";
    return service.connected ? "The latest health check succeeded."
      : "The health check failed. The service may be unavailable or its credentials may be invalid.";
  };

  return (
    <div className="relative">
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
          <span key={key} title={reasonFor(key)} className="inline-flex items-center gap-1.5 whitespace-nowrap">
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
    <details className="mt-0.5 text-[10px]">
      <summary className="cursor-pointer text-muted-foreground">Connection details</summary>
      <div className="absolute right-0 z-50 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border bg-background p-3 text-xs shadow-lg">
        {services.map(([key, name]) => (
          <p key={key} className="mb-2"><strong>{name}:</strong> {reasonFor(key)}</p>
        ))}
        <p className="text-muted-foreground">Reads can use the coordinator’s saved copy. New saves need at least one database online. Connection status does not confirm that every copy is synchronized.</p>
      </div>
    </details>
    </div>
  );
}
