import { subscribeSyncComplete } from "@/lib/sync-registry";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE, nowInTimeZone } from "@/lib/timezone";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { getBillRates } from "./fx.functions";
import { applyBillRates, billRatesAreFresh, type BillRates } from "./rates";
import { subscriptionsStore } from "./store";
import type { SubscriptionsData } from "./types";

const cacheKey = "life:bill-rates-v1";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const serverSnapshot = () => null;
let snapshot: { rates: BillRates | null } | null = null;
const getSnapshot = () => snapshot;
let pending: Promise<void> | null = null;
let failedAt = 0;

function publish(rates: BillRates | null) {
  snapshot = { rates };
  listeners.forEach((listener) => listener());
}

function readCache(): BillRates | null {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) ?? "null") as BillRates | null;
    return saved && Number.isFinite(Date.parse(saved.retrievedAt)) &&
      Array.isArray(saved.rates) && saved.rates.every((rate) => rate && typeof rate.baseCurrency === "string") &&
      Array.isArray(saved.dailyChanges) && saved.dailyChanges.every((change) => change && typeof change.currency === "string") &&
      "incomeRate" in saved
      ? saved : null;
  } catch {
    return null;
  }
}

export function cacheBillRates(rates: BillRates) {
  if (snapshot?.rates && Date.parse(snapshot.rates.retrievedAt) > Date.parse(rates.retrievedAt)) return;
  failedAt = 0;
  try { localStorage.setItem(cacheKey, JSON.stringify(rates)); }
  catch { /* Keep the rate in memory if browser storage is unavailable. */ }
  publish(rates);
}

function refreshRates() {
  if (pending) return pending;
  const saved = readCache();
  if (saved && (!snapshot?.rates || saved.retrievedAt > snapshot.rates.retrievedAt)) publish(saved);
  const now = new Date();
  if ((snapshot?.rates && billRatesAreFresh(snapshot.rates, now)) ||
    (failedAt && now.getTime() - failedAt < 60_000)) return;
  pending = getBillRates()
    .then((rates) => {
      // An unavailable provider can return an empty table. Hold onto a previous rate.
      if (!rates.rates.length) throw new Error("Савласан валютын ханш байхгүй");
      cacheBillRates(rates);
    })
    .catch(() => {
      failedAt = Date.now();
      if (!snapshot) publish(null);
    })
    .finally(() => { pending = null; });
  return pending;
}

export async function getCachedBillRates() {
  await refreshRates();
  return snapshot?.rates ?? null;
}

export function useBillRates(enabled = true) {
  const value = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  const now = new Date();
  const day = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
  const afterCron = nowInTimeZone(DEFAULT_TIME_ZONE, now).getHours() >= 9;
  useEffect(() => {
    if (!enabled) return;
    void refreshRates();
    return subscribeSyncComplete(() => { void refreshRates(); });
  }, [enabled, day, afterCron]);
  return { rates: value?.rates ?? null, isLoading: !value };
}

export function useEstimates(data: SubscriptionsData) {
  const storage = useSyncExternalStore(subscriptionsStore.subscribeStorage, subscriptionsStore.getStorage, subscriptionsStore.getServerStorage);
  const { rates, isLoading } = useBillRates(storage.status !== "boot" && storage.status !== "loading");
  const day = calendarDateInTimeZone();
  const projected = useMemo(() => {
    if (rates) return applyBillRates(data, rates, day);
    if (isLoading) return data;
    return { ...data, fxStatus: { lastSuccessfulRefreshAt: null, isStale: true, staleDays: 0 } };
  }, [data, rates, isLoading, day]);
  return { data: projected, isLoading };
}
