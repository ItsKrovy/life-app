import {
  createDefaultSettings,
  TDBM_COMPOUND,
  normalizePlannerSettings,
  STORAGE_KEY,
  type PlannerSettings,
} from "@/modules/savings/lib/defaults";
import {
  getBlobStatus,
  loadPlannerStateFromBlob,
  savePlannerStateToBlob,
  type BlobStatus,
} from "@/lib/blob.functions";
import { isNetworkFailure, registerSyncRetry } from "@/lib/offline";
import {
  byteSize,
  clearConflict,
  registerConflict,
  samePayload,
  type SyncConflictChoice,
} from "@/lib/sync-conflict";
import { mergePlannerSettings } from "@/modules/savings/lib/merge";

export type StorageSyncStatus =
  | "boot"
  | "loading"
  | "synced"
  | "syncing"
  | "local-only"
  | "error"
  | "not-configured"
  | "conflict";

export type StorageInfo = {
  status: StorageSyncStatus;
  blob: BlobStatus | null;
  lastSyncedAt: string | null;
  error: string | null;
  source: "blob" | "local" | "default" | null;
};

/** Stable defaults — must be referentially equal across getServerSnapshot calls */
const SERVER_SNAPSHOT: PlannerSettings = createDefaultSettings();
const SERVER_STORAGE_INFO: StorageInfo = {
  status: "boot",
  blob: null,
  lastSyncedAt: null,
  error: null,
  source: null,
};

const LOCAL_META_KEY = "mnt-planner-meta-v1";
const LAST_SYNCED_KEY = "life:savings-last-synced-v1";
const BASE_KEY = "life:savings-base-v1";
const BLOB_SAVE_DEBOUNCE_MS = 800;

let cached: PlannerSettings | null = null;
const listeners = new Set<() => void>();
const syncListeners = new Set<() => void>();

let storageInfo: StorageInfo = SERVER_STORAGE_INFO;

let hydrateStarted = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveGeneration = 0;
let pendingRemote: { settings: PlannerSettings; updatedAt: string } | null =
  null;
let resolvingConflict = false;

const SAVINGS_CONFLICT_ID = "savings";
const TDBM_MIGRATION_KEY = "life:savings-tdbm-compound-v1";

function notify() {
  listeners.forEach((l) => l());
}

function notifySync() {
  syncListeners.forEach((l) => l());
}

function setStorageInfo(partial: Partial<StorageInfo>) {
  storageInfo = { ...storageInfo, ...partial };
  notifySync();
}

function readLocalMeta(): { updatedAt: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LOCAL_META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { updatedAt: string };
  } catch {
    return null;
  }
}

function writeLocalMeta(updatedAt: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(LOCAL_META_KEY, JSON.stringify({ updatedAt }));
}

function readLastSynced(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const ts = localStorage.getItem(LAST_SYNCED_KEY);
    return ts && ts.length > 0 ? ts : null;
  } catch {
    return null;
  }
}

function writeLastSynced(updatedAt: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(LAST_SYNCED_KEY, updatedAt);
}

function readBase(): PlannerSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(BASE_KEY);
    if (!raw) return null;
    return normalizePlannerSettings(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeBase(settings: PlannerSettings) {
  if (typeof window === "undefined") return;
  localStorage.setItem(BASE_KEY, JSON.stringify(settings));
}

function cancelPendingSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveGeneration += 1;
}

function restoreLastSynced() {
  if (storageInfo.lastSyncedAt) return;
  const ts = readLastSynced();
  if (ts) storageInfo = { ...storageInfo, lastSyncedAt: ts };
}

function markSynced(updatedAt: string, source: StorageInfo["source"] = "blob") {
  writeLastSynced(updatedAt);
  writeLocalMeta(updatedAt);
  if (cached) writeBase(cached);
  setStorageInfo({
    status: "synced",
    lastSyncedAt: updatedAt,
    error: null,
    source,
  });
}

function markUnreachable(source: StorageInfo["source"], error: string) {
  setStorageInfo({
    status: "local-only",
    source,
    error,
  });
}

function readLocal(): PlannerSettings {
  if (typeof window === "undefined") return SERVER_SNAPSHOT;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSettings();
    return normalizePlannerSettings(JSON.parse(raw));
  } catch {
    return createDefaultSettings();
  }
}

function writeLocal(settings: PlannerSettings, updatedAt?: string) {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  const ts = updatedAt ?? new Date().toISOString();
  writeLocalMeta(ts);
}

export function getPlannerSnapshot(): PlannerSettings {
  if (cached) return cached;
  cached = readLocal();
  return cached;
}

export function getServerPlannerSnapshot(): PlannerSettings {
  return SERVER_SNAPSHOT;
}

export function subscribePlanner(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStorageInfo(): StorageInfo {
  return storageInfo;
}

export function getServerStorageInfo(): StorageInfo {
  return SERVER_STORAGE_INFO;
}

export function subscribeStorageInfo(listener: () => void): () => void {
  syncListeners.add(listener);
  return () => syncListeners.delete(listener);
}

function hasStoredLocal(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LOCAL_META_KEY),
  );
}

function dropConflict() {
  pendingRemote = null;
  clearConflict(SAVINGS_CONFLICT_ID);
}

function publishConflict(
  localSettings: PlannerSettings,
  remoteSettings: PlannerSettings,
  remoteTs: string,
) {
  pendingRemote = { settings: remoteSettings, updatedAt: remoteTs };
  registerConflict({
    id: SAVINGS_CONFLICT_ID,
    title: "Savings",
    local: {
      updatedAt: readLocalMeta()?.updatedAt ?? null,
      sizeBytes: byteSize(localSettings),
      payload: localSettings,
    },
    remote: {
      updatedAt: remoteTs,
      sizeBytes: byteSize(remoteSettings),
      payload: remoteSettings,
    },
    resolve: resolvePlannerConflict,
  });
  setStorageInfo({
    status: "conflict",
    source: "local",
    error: null,
  });
}

async function mergeIfRemoteChanged(
  settings: PlannerSettings,
): Promise<PlannerSettings> {
  let remote: Awaited<ReturnType<typeof loadPlannerStateFromBlob>>;
  try {
    remote = await loadPlannerStateFromBlob();
  } catch {
    return settings;
  }
  if (!remote.ok || !remote.envelope) return settings;
  const remoteTs = remote.envelope.updatedAt;
  if (storageInfo.lastSyncedAt && storageInfo.lastSyncedAt === remoteTs) {
    return settings;
  }
  const remoteSettings = remote.envelope.settings;
  if (samePayload(settings, remoteSettings)) return settings;
  const merged = mergePlannerSettings({
    base: readBase(),
    local: settings,
    remote: remoteSettings,
    localUpdatedAt: readLocalMeta()?.updatedAt ?? null,
    remoteUpdatedAt: remoteTs,
  });
  cached = merged;
  writeLocal(cached);
  notify();
  return merged;
}

async function pushLocal(
  settings: PlannerSettings,
  source: StorageInfo["source"] = "local",
  opts?: { skipRemoteMerge?: boolean },
) {
  setStorageInfo({ status: "syncing", source, error: null });
  try {
    const toSave = opts?.skipRemoteMerge
      ? settings
      : await mergeIfRemoteChanged(settings);
    const res = await savePlannerStateToBlob({ data: toSave });
    if (res.ok) {
      markSynced(res.updatedAt);
      return;
    }
    setStorageInfo({
      status: res.error.includes("not configured") ? "not-configured" : "error",
      source: "local",
      error: res.error,
    });
  } catch (err) {
    markUnreachable(
      "local",
      isNetworkFailure(err)
        ? "Offline"
        : err instanceof Error
          ? err.message
          : "Cannot reach cloud",
    );
  }
}

function scheduleBlobSave() {
  if (typeof window === "undefined") return;
  if (pendingRemote || storageInfo.status === "conflict") return;
  if (storageInfo.status === "loading") return;
  if (storageInfo.blob && !storageInfo.blob.configured) return;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    markUnreachable("local", "Offline");
    return;
  }

  if (saveTimer) clearTimeout(saveTimer);
  const gen = ++saveGeneration;
  setStorageInfo({ status: "syncing", error: null });

  saveTimer = setTimeout(() => {
    void (async () => {
      if (gen !== saveGeneration) return;
      await pushLocal(getPlannerSnapshot());
    })();
  }, BLOB_SAVE_DEBOUNCE_MS);
}

export function setPlannerSettings(
  next: PlannerSettings | ((prev: PlannerSettings) => PlannerSettings),
): void {
  const prev = getPlannerSnapshot();
  const updated = typeof next === "function" ? next(prev) : next;
  if (updated === prev) return;
  // Commit memory only after the durable local write succeeds.
  writeLocal(updated);
  cached = updated;
  notify();
  scheduleBlobSave();
}

export function patchPlannerSettings(partial: Partial<PlannerSettings>): void {
  setPlannerSettings((s) => ({ ...s, ...partial }));
}

/**
 * Load both copies. Use the only one that exists; if they differ, merge
 * instead of asking which to keep.
 */
async function persistTdbmMigration(settings: PlannerSettings) {
  if (typeof window === "undefined") return;
  if (localStorage.getItem(TDBM_MIGRATION_KEY) === "1") return;
  if (settings.productId !== TDBM_COMPOUND.productId) return;
  if (
    storageInfo.status === "conflict" ||
    storageInfo.status === "not-configured" ||
    storageInfo.status === "local-only" ||
    storageInfo.status === "error" ||
    storageInfo.status === "boot" ||
    storageInfo.status === "loading"
  ) {
    return;
  }
  await pushLocal(settings, "local", { skipRemoteMerge: true });
  if (storageInfo.status === "synced") {
    localStorage.setItem(TDBM_MIGRATION_KEY, "1");
  }
}

export async function hydratePlannerFromCloud(): Promise<void> {
  if (typeof window === "undefined" || hydrateStarted) return;
  hydrateStarted = true;
  restoreLastSynced();

  try {
    await hydratePlannerFromCloudBody();
  } finally {
    if (storageInfo.status === "synced") {
      void persistTdbmMigration(getPlannerSnapshot());
    }
  }
}

async function hydratePlannerFromCloudBody(): Promise<void> {
  setStorageInfo({ status: "loading", error: null });

  // Immediate local paint already happened via getPlannerSnapshot
  const localSettings = getPlannerSnapshot();
  const hasLocal = hasStoredLocal();
  const localSource = hasLocal ? "local" : "default";

  let status: BlobStatus;
  try {
    status = await getBlobStatus();
  } catch (err) {
    markUnreachable(
      localSource,
      isNetworkFailure(err)
        ? "Offline"
        : err instanceof Error
          ? err.message
          : "Cannot reach cloud",
    );
    return;
  }
  setStorageInfo({ blob: status });

  if (!status.configured) {
    setStorageInfo({
      status: "not-configured",
      source: localSource,
      error: status.error ?? null,
    });
    return;
  }

  if (!status.connected) {
    markUnreachable(localSource, status.error ?? "Cannot reach cloud");
    return;
  }

  let remote: Awaited<ReturnType<typeof loadPlannerStateFromBlob>>;
  try {
    remote = await loadPlannerStateFromBlob();
  } catch (err) {
    markUnreachable(
      localSource,
      isNetworkFailure(err)
        ? "Offline"
        : err instanceof Error
          ? err.message
          : "Cannot reach cloud",
    );
    return;
  }
  if (!remote.ok) {
    markUnreachable(localSource, remote.error);
    return;
  }

  if (remote.envelope) {
    const remoteTs = remote.envelope.updatedAt;
    const remoteSettings = remote.envelope.settings;

    if (!hasLocal) {
      cancelPendingSave();
      cached = remoteSettings;
      writeLocal(cached, remoteTs);
      notify();
      markSynced(remoteTs);
      return;
    }

    const localNow = getPlannerSnapshot();
    if (samePayload(localNow, remoteSettings)) {
      markSynced(remoteTs);
      return;
    }

    if (storageInfo.lastSyncedAt && storageInfo.lastSyncedAt === remoteTs) {
      await pushLocal(localNow);
      return;
    }

    const merged = mergePlannerSettings({
      base: readBase(),
      local: localNow,
      remote: remoteSettings,
      localUpdatedAt: readLocalMeta()?.updatedAt ?? null,
      remoteUpdatedAt: remoteTs,
    });
    cancelPendingSave();
    cached = merged;
    writeLocal(cached);
    notify();
    await pushLocal(merged, "local", { skipRemoteMerge: true });
    return;
  }

  // Blob empty — seed from local if user has data, else defaults
  const hasLocalData =
    hasLocal ||
    localSettings.balance !== createDefaultSettings().balance ||
    localSettings.foreseeScenarios.length > 0 ||
    localSettings.depositHistory.length > 0;

  if (hasLocalData) {
    await pushLocal(localSettings);
    return;
  }

  // Fresh install — keep defaults, ready for first save to blob
  setStorageInfo({
    status: "synced",
    source: "default",
    lastSyncedAt: null,
    error: null,
  });
}

export async function resolvePlannerConflict(
  choice: SyncConflictChoice,
): Promise<void> {
  if (!pendingRemote || resolvingConflict) return;
  resolvingConflict = true;
  const remote = pendingRemote;

  try {
    if (choice === "blob") {
      cancelPendingSave();
      cached = remote.settings;
      writeLocal(cached, remote.updatedAt);
      notify();
      dropConflict();
      markSynced(remote.updatedAt);
      return;
    }

    setStorageInfo({ status: "syncing", source: "local", error: null });
    const localSettings = getPlannerSnapshot();
    try {
      const push = await savePlannerStateToBlob({ data: localSettings });
      if (!push.ok) {
        setStorageInfo({
          status: "conflict",
          source: "local",
          error: push.error,
        });
        throw new Error(push.error);
      }
      dropConflict();
      markSynced(push.updatedAt);
    } catch (err) {
      if (storageInfo.status !== "conflict") {
        setStorageInfo({
          status: "conflict",
          source: "local",
          error: err instanceof Error ? err.message : "Cannot reach cloud",
        });
      }
      throw err;
    }
  } finally {
    resolvingConflict = false;
  }
}

/** Force re-check blob connectivity + reload remote state */
export async function refreshCloudSync(): Promise<void> {
  hydrateStarted = false;
  dropConflict();
  await hydratePlannerFromCloud();
}

function retryFromOffline() {
  if (resolvingConflict) return;
  if (pendingRemote || storageInfo.status === "conflict") return;
  if (storageInfo.status !== "local-only" && storageInfo.status !== "error") {
    return;
  }
  hydrateStarted = false;
  void hydratePlannerFromCloud();
}

if (typeof window !== "undefined") {
  restoreLastSynced();
  registerSyncRetry(retryFromOffline);
}
