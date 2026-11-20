import { subscribeSyncComplete } from "@/lib/sync-registry";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { estimateBills } from "./fx.functions";
import { subscriptionsStore } from "./store";
import type { SubscriptionsData } from "./types";

type Entry = {
  value: SubscriptionsData | null;
  updatedAt: number;
  pending: Promise<void> | null;
  listeners: Set<() => void>;
};
// Share estimates across the home card, bills page, and spending dashboard.
// Weak keys release obsolete versions after bill edits.
const entries = new WeakMap<SubscriptionsData, Entry>();
const cacheKey = "life:bill-estimates-v2";
function entryFor(data: SubscriptionsData): Entry {
  let entry = entries.get(data);
  if (!entry) {
    let value: SubscriptionsData | null = null;
    if (typeof window !== "undefined") {
      try {
        const saved = JSON.parse(localStorage.getItem(cacheKey) ?? "null");
        if (saved?.input === JSON.stringify(data)) value = saved.value;
      } catch { /* Cache unavailable. */ }
    }
    entry = { value, updatedAt: 0, pending: null, listeners: new Set() };
    entries.set(data, entry);
  }
  return entry;
}

function refresh(data: SubscriptionsData, entry: Entry) {
  if (entry.pending || Date.now() - entry.updatedAt < 60_000) return;
  entry.pending = estimateBills({ data })
    .then((value) => {
      entry.value = value;
      try { localStorage.setItem(cacheKey, JSON.stringify({ input: JSON.stringify(data), value })); }
      catch { /* Storage may be full. */ }
    })
    .catch(() => {
      entry.value = {
        ...(entry.value ?? data),
        fxStatus: {
          ...entry.value?.fxStatus,
          lastSuccessfulRefreshAt: entry.value?.fxStatus?.lastSuccessfulRefreshAt ?? null,
          isStale: true,
          staleDays: entry.value?.fxStatus?.staleDays ?? 0,
        },
      };
    })
    .finally(() => {
      entry.updatedAt = Date.now();
      entry.pending = null;
      entry.listeners.forEach((listener) => listener());
    });
}
const serverEstimate = () => null;

export function useEstimates(data: SubscriptionsData) {
  const storage = useSyncExternalStore(subscriptionsStore.subscribeStorage, subscriptionsStore.getStorage, subscriptionsStore.getServerStorage);
  const ready = storage.status !== "boot" && storage.status !== "loading";
  const opened = useRef(false);
  const entry = entryFor(data);
  const subscribe = useCallback((listener: () => void) => {
    entry.listeners.add(listener);
    return () => { entry.listeners.delete(listener); };
  }, [entry]);
  const getSnapshot = useCallback(() => entry.value, [entry]);
  const value = useSyncExternalStore(subscribe, getSnapshot, serverEstimate);
  useEffect(() => {
    if (!ready) return;
    if (!opened.current) {
      opened.current = true;
      if (!entry.value || !entry.value.fxStatus || !("incomeRate" in entry.value.fxStatus)) refresh(data, entry);
    }
    return subscribeSyncComplete(() => refresh(data, entry));
  }, [data, entry, ready]);
  return { data: value ?? data, isLoading: !value };
}
