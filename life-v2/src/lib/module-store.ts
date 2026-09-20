/**
 * Client store factory for My Personal Space modules.
 *
 * Each module gets its own JSON document in Postgres and a localStorage
 * cache. Agents should call this instead of inventing a new persistence layer.
 *
 *   const store = createModuleStore({
 *     id: "fasting",
 *     blobPath: "fasting/data.json",
 *     localKey: "life:fasting-v1",
 *     defaultValue: createDefaultFasting,
 *     normalize: normalizeFasting,
 *   })
 */

import {
  getBlobStatus,
  loadJsonBlob,
  saveJsonBlob,
  type BlobStatus,
} from "@/lib/blob.functions";
import {
  isNetworkFailure,
  registerSyncRetry,
} from "@/lib/offline";
import type { MergeArgs } from "@/lib/merge";
import {
  byteSize,
  clearConflict,
  registerConflict,
  samePayload,
  type SyncConflictChoice,
} from "@/lib/sync-conflict";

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

export type ModuleStoreConfig<T> = {
  id: string;
  blobPath: string;
  localKey: string;
  defaultValue: () => T;
  normalize: (raw: unknown) => T;
  /** Shown in the keep-this-copy dialog. Defaults to `id`. */
  title?: string;
  /** Last-modified for conflict comparison. Never used to auto-overwrite. */
  getUpdatedAt?: (value: T) => string | undefined;
  /** Extra localStorage keys to try on first load (old apps). */
  legacyLocalKeys?: string[];
  /**
   * 3-way merge when local and Blob diverged. If omitted, the keep-this-copy
   * dialog still asks. Spend and savings both provide this.
   */
  merge?: (args: MergeArgs<T>) => T;
  /** Runs after cached value changes (hydrate, merge, set). */
  onCommit?: (prev: T, next: T) => void;
  /** Runs after a successful Blob push. */
  afterSave?: (value: T) => void | Promise<void>;
};

export type ModuleStore<T> = {
  id: string;
  blobPath: string;
  subscribe: (listener: () => void) => () => void;
  subscribeStorage: (listener: () => void) => () => void;
  get: () => T;
  getServer: () => T;
  getStorage: () => StorageInfo;
  getServerStorage: () => StorageInfo;
  set: (next: T | ((prev: T) => T)) => T;
  hydrate: () => Promise<void>;
  refresh: () => Promise<void>;
  pull: () => Promise<T>;
  push: () => Promise<void>;
  resolveConflict: (choice: SyncConflictChoice) => Promise<void>;
};

const BLOB_SAVE_DEBOUNCE_MS = 800;

export function createModuleStore<T>(
  config: ModuleStoreConfig<T>
): ModuleStore<T> {
  const serverSnapshot = config.defaultValue();
  const serverStorage: StorageInfo = {
    status: "boot",
    blob: null,
    lastSyncedAt: null,
    error: null,
    source: null,
  };

  const listeners = new Set<() => void>();
  const syncListeners = new Set<() => void>();

  let cached: T | null = null;
  let storageInfo: StorageInfo = serverStorage;
  let hydrateStarted = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let saveGeneration = 0;
  let pendingRemote: { value: T; updatedAt: string } | null = null;
  let resolvingConflict = false;
  const title = config.title ?? config.id;
  const baseKey = `${config.localKey}:base`;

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

  function readLocal(): T {
    if (typeof window === "undefined") return serverSnapshot;
    const keys = [config.localKey, ...(config.legacyLocalKeys ?? [])];
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed: unknown = JSON.parse(raw);
        // Unwrap `{ updatedAt, data }` if a previous save wrote the envelope.
        const body =
          parsed &&
          typeof parsed === "object" &&
          "data" in parsed &&
          (parsed as { data: unknown }).data !== undefined
            ? (parsed as { data: unknown }).data
            : parsed;
        return config.normalize(body);
      } catch {
        // try next key
      }
    }
    return config.defaultValue();
  }

  function writeLocal(value: T) {
    if (typeof window === "undefined") return;
    localStorage.setItem(config.localKey, JSON.stringify(value));
  }

  const syncMetaKey = `${config.localKey}:sync`;

  function readLastSynced(): string | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = localStorage.getItem(syncMetaKey);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const ts = (parsed as { lastSyncedAt?: unknown }).lastSyncedAt;
      return typeof ts === "string" && ts ? ts : null;
    } catch {
      return null;
    }
  }

  function writeLastSynced(updatedAt: string) {
    if (typeof window === "undefined") return;
    localStorage.setItem(
      syncMetaKey,
      JSON.stringify({ lastSyncedAt: updatedAt })
    );
  }

  function readBase(): T | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = localStorage.getItem(baseKey);
      if (!raw) return null;
      return config.normalize(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function writeBase(value: T) {
    if (typeof window === "undefined") return;
    localStorage.setItem(baseKey, JSON.stringify(value));
  }

  function cancelPendingSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveGeneration += 1;
  }

  function commit(next: T) {
    const prev = cached ?? readLocal();
    cached = next;
    writeLocal(cached);
    notify();
    if (!config.onCommit) return;
    try {
      config.onCommit(prev, cached);
    } catch {
      // Module side-effects must not block persistence.
    }
  }

  function restoreLastSynced() {
    if (storageInfo.lastSyncedAt) return;
    const ts = readLastSynced();
    if (ts) storageInfo = { ...storageInfo, lastSyncedAt: ts };
  }

  function markSynced(updatedAt: string, source: StorageInfo["source"] = "blob") {
    writeLastSynced(updatedAt);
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

  function getUpdatedAt(value: T): string | null {
    const raw = config.getUpdatedAt?.(value);
    return raw || null;
  }

  function hasStoredLocal(): boolean {
    if (typeof window === "undefined") return false;
    const keys = [config.localKey, ...(config.legacyLocalKeys ?? [])];
    return keys.some((key) => {
      const raw = localStorage.getItem(key);
      return Boolean(raw && raw !== "null" && raw !== "undefined");
    });
  }

  /** Raw last-modified from disk — do not use normalize(), which may invent "now". */
  function readLocalTimestamp(): string | null {
    if (typeof window === "undefined") return null;
    const keys = [config.localKey, ...(config.legacyLocalKeys ?? [])];
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") continue;
        const obj = parsed as {
          updatedAt?: unknown;
          data?: { updatedAt?: unknown };
        };
        if (typeof obj.updatedAt === "string" && obj.updatedAt) {
          return obj.updatedAt;
        }
        if (
          obj.data &&
          typeof obj.data === "object" &&
          typeof obj.data.updatedAt === "string" &&
          obj.data.updatedAt
        ) {
          return obj.data.updatedAt;
        }
      } catch {
        // try next key
      }
    }
    return getUpdatedAt(readLocal());
  }

  function publishConflict(localValue: T, remoteValue: T, remoteTs: string) {
    pendingRemote = { value: remoteValue, updatedAt: remoteTs };
    registerConflict({
      id: config.id,
      title,
      local: {
        updatedAt: readLocalTimestamp(),
        sizeBytes: byteSize(localValue),
        payload: localValue,
      },
      remote: {
        updatedAt: remoteTs,
        sizeBytes: byteSize(remoteValue),
        payload: remoteValue,
      },
      resolve: resolveConflict,
    });
    setStorageInfo({
      status: "conflict",
      source: "local",
      error: null,
    });
  }

  function dropConflict() {
    pendingRemote = null;
    clearConflict(config.id);
  }

  async function mergeIfRemoteChanged(value: T): Promise<T> {
    if (!config.merge) return value;
    let remote: Awaited<ReturnType<typeof loadJsonBlob>>;
    try {
      remote = await loadJsonBlob({ data: { pathname: config.blobPath } });
    } catch {
      return value;
    }
    if (!remote.ok || !remote.envelope) return value;
    const remoteTs = remote.envelope.updatedAt;
    if (storageInfo.lastSyncedAt && storageInfo.lastSyncedAt === remoteTs) {
      return value;
    }
    const remoteValue = config.normalize(remote.envelope.data);
    if (samePayload(value, remoteValue)) return value;
    const merged = config.merge({
      base: readBase(),
      local: value,
      remote: remoteValue,
      localUpdatedAt: readLocalTimestamp(),
      remoteUpdatedAt: remoteTs,
    });
    commit(merged);
    return merged;
  }

  async function pushLocal(
    value: T,
    source: StorageInfo["source"] = "local",
    opts?: { skipRemoteMerge?: boolean }
  ) {
    setStorageInfo({ status: "syncing", source, error: null });
    try {
      const toSave = opts?.skipRemoteMerge
        ? value
        : await mergeIfRemoteChanged(value);
      const res = await saveJsonBlob({
        data: { pathname: config.blobPath, value: toSave },
      });
      if (res.ok) {
        markSynced(res.updatedAt);
        if (config.afterSave) {
          try {
            await config.afterSave(toSave);
          } catch {
            // Module side-effects must not fail persistence.
          }
        }
        return;
      }
      setStorageInfo({
        status:
          res.error.includes("not configured") ? "not-configured" : "error",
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
            : "Cannot reach cloud"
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
        await pushLocal(get());
      })();
    }, BLOB_SAVE_DEBOUNCE_MS);
  }

  function get(): T {
    if (cached) return cached;
    cached = readLocal();
    return cached;
  }

  function set(next: T | ((prev: T) => T)): T {
    const prev = get();
    const resolved =
      typeof next === "function" ? (next as (p: T) => T)(prev) : next;
    commit(resolved);
    scheduleBlobSave();
    return cached!;
  }

  async function hydrate(): Promise<void> {
    if (typeof window === "undefined" || hydrateStarted) return;
    hydrateStarted = true;
    restoreLastSynced();

    setStorageInfo({ status: "loading", error: null });

    const localValue = get();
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
            : "Cannot reach cloud"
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

    let remote: Awaited<ReturnType<typeof loadJsonBlob>>;
    try {
      remote = await loadJsonBlob({ data: { pathname: config.blobPath } });
    } catch (err) {
      markUnreachable(
        localSource,
        isNetworkFailure(err)
          ? "Offline"
          : err instanceof Error
            ? err.message
            : "Cannot reach cloud"
      );
      return;
    }
    if (!remote.ok) {
      markUnreachable(localSource, remote.error);
      return;
    }

    if (remote.envelope) {
      const remoteValue = config.normalize(remote.envelope.data);
      const remoteTs = remote.envelope.updatedAt;

      if (!hasLocal) {
        cancelPendingSave();
        commit(remoteValue);
        markSynced(remoteTs);
        return;
      }

      const localNow = get();
      if (samePayload(localNow, remoteValue)) {
        markSynced(remoteTs);
        return;
      }

      // Blob is still the copy we last synced — local edits are ours to push.
      if (storageInfo.lastSyncedAt && storageInfo.lastSyncedAt === remoteTs) {
        await pushLocal(localNow);
        return;
      }

      if (config.merge) {
        const merged = config.merge({
          base: readBase(),
          local: localNow,
          remote: remoteValue,
          localUpdatedAt: readLocalTimestamp(),
          remoteUpdatedAt: remoteTs,
        });
        cancelPendingSave();
        commit(merged);
        await pushLocal(merged, "local", { skipRemoteMerge: true });
        return;
      }

      publishConflict(localNow, remoteValue, remoteTs);
      return;
    }

    if (hasLocal) {
      await pushLocal(localValue);
      return;
    }

    setStorageInfo({
      status: "synced",
      source: "default",
      lastSyncedAt: null,
      error: null,
    });
  }

  async function resolveConflict(choice: SyncConflictChoice): Promise<void> {
    if (!pendingRemote || resolvingConflict) return;
    resolvingConflict = true;
    const remote = pendingRemote;

    try {
      if (choice === "blob") {
        cancelPendingSave();
        commit(remote.value);
        dropConflict();
        markSynced(remote.updatedAt);
        return;
      }

      setStorageInfo({ status: "syncing", source: "local", error: null });
      const localValue = get();
      try {
        const push = await saveJsonBlob({
          data: { pathname: config.blobPath, value: localValue },
        });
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
        if (config.afterSave) {
          try {
            await config.afterSave(localValue);
          } catch {
            // Module side-effects must not fail persistence.
          }
        }
      } catch (err) {
        if (storageInfo.status !== "conflict") {
          setStorageInfo({
            status: "conflict",
            source: "local",
            error:
              err instanceof Error ? err.message : "Cannot reach cloud",
          });
        }
        throw err;
      }
    } finally {
      resolvingConflict = false;
    }
  }

  async function refresh(): Promise<void> {
    hydrateStarted = false;
    dropConflict();
    await hydrate();
  }

  async function pull(): Promise<T> {
    dropConflict();
    setStorageInfo({ status: "syncing", error: null });
    try {
      const remote = await loadJsonBlob({
        data: { pathname: config.blobPath },
      });
      if (!remote.ok) {
        setStorageInfo({ status: "error", error: remote.error });
        throw new Error(remote.error);
      }
      if (!remote.envelope) {
        const local = get();
        await pushLocal(local);
        return local;
      }
      cancelPendingSave();
      commit(config.normalize(remote.envelope.data));
      markSynced(remote.envelope.updatedAt);
      return cached!;
    } catch (err) {
      markUnreachable(
        "local",
        isNetworkFailure(err)
          ? "Offline"
          : err instanceof Error
            ? err.message
            : "Cannot reach cloud"
      );
      throw err;
    }
  }

  async function push(): Promise<void> {
    dropConflict();
    await pushLocal(get());
    if (storageInfo.status !== "synced") {
      throw new Error(storageInfo.error ?? "Cannot reach cloud");
    }
  }

  function retryFromOffline() {
    if (resolvingConflict) return;
    if (pendingRemote || storageInfo.status === "conflict") return;
    if (storageInfo.status !== "local-only" && storageInfo.status !== "error") {
      return;
    }
    hydrateStarted = false;
    void hydrate();
  }

  if (typeof window !== "undefined") {
    restoreLastSynced();
    registerSyncRetry(retryFromOffline);
  }

  return {
    id: config.id,
    blobPath: config.blobPath,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeStorage: (listener) => {
      syncListeners.add(listener);
      return () => syncListeners.delete(listener);
    },
    get,
    getServer: () => serverSnapshot,
    getStorage: () => storageInfo,
    getServerStorage: () => serverStorage,
    set,
    hydrate,
    refresh,
    pull,
    push,
    resolveConflict,
  };
}
