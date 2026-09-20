import { diffActionLogs } from "@/modules/spend/lib/action-log";
import { recordActionLogs } from "@/modules/spend/lib/action-log-store";
import { normalizeAppData, touch } from "@/modules/spend/lib/appData";
import { spendStore } from "@/modules/spend/lib/store";
import {
  createDefaultAppData,
  type AppData,
  type AppSettings,
  type Budget,
  type Expense,
  type RevenueConfig,
  type SyncStatus,
} from "@/modules/spend/types";

export function subscribeSyncStatus(listener: () => void): () => void {
  return spendStore.subscribeStorage(listener);
}

export function getSyncStatus(): SyncStatus {
  const status = spendStore.getStorage().status;
  switch (status) {
    case "synced":
      return "synced";
    case "syncing":
    case "loading":
    case "boot":
      return "syncing";
    case "error":
      return "error";
    case "conflict":
      return "conflict";
    case "local-only":
    case "not-configured":
      return "offline";
    default:
      return "local";
  }
}

export function getLastSyncError(): string | null {
  return spendStore.getStorage().error;
}

export function peekLocalAppData(): AppData | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("life:spend-v1");
    if (raw) return normalizeAppData(JSON.parse(raw));
    const legacy = localStorage.getItem("finance-app:app-data");
    if (legacy) return normalizeAppData(JSON.parse(legacy));
  } catch {
    // ignore
  }
  return null;
}

export async function loadAppData(): Promise<AppData> {
  await spendStore.hydrate();
  return spendStore.get();
}

export function getCachedAppData(): AppData {
  return spendStore.get();
}

export async function updateAppData(
  updater: (current: AppData) => AppData
): Promise<AppData> {
  const prev = spendStore.get();
  const next = touch(updater(prev));
  spendStore.set(next);
  try {
    recordActionLogs(
      diffActionLogs(prev, next, { source: "ui", at: next.updatedAt }),
    );
  } catch {
    // Logging must not block spend writes.
  }
  return next;
}

export async function replaceAppData(data: AppData): Promise<AppData> {
  return updateAppData(() => normalizeAppData(data));
}

export function loadExpenses(): Expense[] {
  return getCachedAppData().expenses;
}

export async function saveExpenses(expenses: Expense[]): Promise<void> {
  await updateAppData((d) => ({ ...d, expenses }));
}

export function loadBudget(): Budget {
  return getCachedAppData().budget;
}

export async function saveBudget(budget: Budget): Promise<void> {
  await updateAppData((d) => ({ ...d, budget }));
}

export function loadSettings(): AppSettings {
  return getCachedAppData().settings;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await updateAppData((d) => ({ ...d, settings }));
}

export function loadRevenue(): RevenueConfig {
  return getCachedAppData().revenue;
}

export async function saveRevenue(config: RevenueConfig): Promise<void> {
  await updateAppData((d) => ({ ...d, revenue: config }));
}

export function exportData(): string {
  return JSON.stringify(getCachedAppData(), null, 2);
}

export async function importData(
  json: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const parsed: unknown = JSON.parse(json);
    await replaceAppData(normalizeAppData(parsed));
    return { ok: true };
  } catch {
    return { ok: false, error: "Invalid JSON file" };
  }
}

export async function clearAllData(): Promise<void> {
  await replaceAppData(createDefaultAppData());
}

export async function pullFromCloud(): Promise<AppData> {
  return spendStore.pull();
}

export async function pushToCloud(): Promise<void> {
  await spendStore.push();
}
