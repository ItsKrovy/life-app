import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  Cloud,
  CloudOff,
  HardDrive,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import { getBlobStatus, type BlobStatus } from "@/lib/blob.functions";
import {
  getOnlineSnapshot,
  getServerOnlineSnapshot,
  retryPendingSync,
  subscribeOnline,
} from "@/lib/offline";
import {
  getConflicts,
  getServerConflicts,
  subscribeConflicts,
} from "@/lib/sync-conflict";
import { cn } from "@/lib/utils";

type Tone = "loading" | "ok" | "off" | "error" | "conflict" | "offline";

export function StorageIndicator() {
  const [status, setStatus] = useState<BlobStatus | null>(null);
  const online = useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getServerOnlineSnapshot
  );
  const conflicts = useSyncExternalStore(
    subscribeConflicts,
    getConflicts,
    getServerConflicts
  );

  useEffect(() => {
    if (!online) {
      setStatus({
        configured: true,
        connected: false,
        error: "Offline",
      });
      return;
    }
    setStatus(null);
    let cancelled = false;
    void getBlobStatus()
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({
            configured: true,
            connected: false,
            error: "Offline",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [online]);

  const tone: Tone = conflicts.length
    ? "conflict"
    : !online
      ? "offline"
      : !status
        ? "loading"
        : !status.configured
          ? "off"
          : status.connected
            ? "ok"
            : "error";

  const label =
    tone === "conflict"
      ? "Choose copy"
      : tone === "offline"
        ? "Offline"
        : tone === "loading"
          ? "Storage…"
          : tone === "ok"
            ? "Cloud online"
            : tone === "off"
              ? "Cloud off"
              : "Cloud error";

  return (
    <button
      type="button"
      title={
        conflicts.length
          ? `${conflicts.map((item) => item.title).join(", ")}: this device and the cloud differ`
          : (status?.error ?? label)
      }
      onClick={() => {
        if (!online) return;
        retryPendingSync();
        void getBlobStatus()
          .then(setStatus)
          .catch(() => {
            setStatus({
              configured: true,
              connected: false,
              error: "Offline",
            });
          });
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
        tone === "ok" &&
          "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
        tone === "loading" && "border-sky-500/30 bg-sky-500/10 text-sky-400",
        tone === "off" && "border-zinc-700 bg-zinc-900 text-zinc-500",
        tone === "offline" && "border-zinc-700 bg-zinc-900 text-zinc-400",
        tone === "error" && "border-red-500/30 bg-red-500/10 text-red-400",
        tone === "conflict" &&
          "border-amber-500/30 bg-amber-500/10 text-amber-400"
      )}
    >
      {tone === "loading" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : tone === "ok" ? (
        <Cloud className="h-3.5 w-3.5" />
      ) : tone === "off" || tone === "offline" ? (
        <CloudOff className="h-3.5 w-3.5" />
      ) : tone === "error" ? (
        <AlertCircle className="h-3.5 w-3.5" />
      ) : tone === "conflict" ? (
        <TriangleAlert className="h-3.5 w-3.5" />
      ) : (
        <HardDrive className="h-3.5 w-3.5" />
      )}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
