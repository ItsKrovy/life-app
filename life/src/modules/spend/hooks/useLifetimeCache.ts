import { useSyncExternalStore } from "react";
import {
  isLifetimeCachePopulated,
  type LifetimeCache,
} from "../lib/lifetime-cache";
import { summaryStore } from "../lib/summary-store";

export type LifetimeCacheStatus = "loading" | "ready" | "missing" | "error";

export function useLifetimeCache(): {
  status: LifetimeCacheStatus;
  cache: LifetimeCache | null;
  error: string | null;
} {
  const cache = useSyncExternalStore(
    summaryStore.subscribe,
    summaryStore.get,
    summaryStore.getServer,
  );
  const storage = useSyncExternalStore(
    summaryStore.subscribeStorage,
    summaryStore.getStorage,
    summaryStore.getServerStorage,
  );

  const populated = isLifetimeCachePopulated(cache);
  const status: LifetimeCacheStatus = populated
    ? "ready"
    : storage.status === "boot" ||
        storage.status === "loading" ||
        storage.status === "syncing"
      ? "loading"
      : storage.status === "error"
        ? "error"
        : "missing";

  return {
    status,
    cache: populated ? cache : null,
    error: storage.error,
  };
}
