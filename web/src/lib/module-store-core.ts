import type { SaveContext } from "./coordinator-client";
import type { Version } from "./storage-protocol";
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

import type { BlobStatus } from "@/lib/blob.functions";
import type { MergeArgs } from "@/lib/merge";
import {
  byteSize,
  clearConflict,
  registerConflict,
  samePayload,
  type SyncConflictChoice,
} from "@/lib/sync-conflict";

export type StorageSyncStatus =
  | "cached"
  | "boot"
  | "loading"
  | "synced"
  | "syncing"
  | "local-only"
  | "error"
  | "not-configured"
  | "conflict";

export type StorageInfo = {
  privateWorkspace?: boolean;
  status: StorageSyncStatus;
  blob: BlobStatus | null;
  lastSyncedAt: string | null;
  error: string | null;
  source: "blob" | "local" | "default" | null;
  cloudSyncEnabled?: boolean;
  localSaveError?: boolean;
};

export type StoreTransport<T> = {
  status: () => Promise<BlobStatus>;
  load: () => Promise<
    | { ok: true; envelope: { data: T; updatedAt: string } | null; version?: Version | null }
    | { ok: false; error: string; conflict?: boolean }
  >;
  save: (value: T, context?: SaveContext) => Promise<
    | { ok: true; updatedAt: string; value?: T; version?: Version }
    | { ok: false; error: string; conflict?: boolean }
  >;
};

export type ModuleStoreConfig<T> = {
  transport?: StoreTransport<T>;
  /** Compatibility hooks for stores with existing metadata formats. */
  baseKey?: string;
  readSyncTime?: () => string | null;
  writeSyncTime?: (time: string) => void;
  readLocalTime?: () => string | null;
  writeLocalTime?: (time: string) => void;
  id: string;
  blobPath: string;
  localKey: string;
  defaultValue: () => T;
  normalize: (raw: unknown) => T;
  /** Shown in the keep-this-copy dialog. Defaults to `id`. */
  title?: string;
  /** Last-modified for conflict comparison. Never used to auto-overwrite. */
  getUpdatedAt?: (value: T) => string | undefined;
  /** Idle time before an automatic cloud save. Local edits are cached immediately. */
  saveDebounceMs?: number;
  /** Use local storage until this browser profile explicitly enables cloud sync. */
  cloudSyncOptIn?: boolean;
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
  hydrate: (preferCache?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  pull: () => Promise<T>;
  push: () => Promise<void>;
  setCloudSyncEnabled: (enabled: boolean) => Promise<void>;
  resolveConflict: (choice: SyncConflictChoice) => Promise<void>;
};

export function createStore<T>(
  config: ModuleStoreConfig<T>,
  transport: StoreTransport<T>,
  registerSyncRetry: (retry: () => void) => unknown,
  isNetworkFailure: (error: unknown) => boolean,
): ModuleStore<T> {
  const serverSnapshot = config.defaultValue();
  const serverStorage: StorageInfo = {
    status: "boot",
    blob: null,
    lastSyncedAt: null,
    error: null,
    source: null,
    ...(config.cloudSyncOptIn ? { cloudSyncEnabled: false } : {}),
  };
  const cloudSyncKey = config.cloudSyncOptIn ? `${config.localKey}:cloud-sync` : undefined;
  function readCloudSyncPreference() {
    if (typeof window === "undefined" || !cloudSyncKey) return false;
    try {
      return localStorage.getItem(cloudSyncKey) === "true";
    } catch {
      return false;
    }
  }

  const listeners = new Set<() => void>();
  const syncListeners = new Set<() => void>();

  let cached: T | null = null;
  let storageInfo: StorageInfo = readCloudSyncPreference()
    ? { ...serverStorage, cloudSyncEnabled: true }
    : serverStorage;
  let cloudSyncGeneration = 0;
  // A response started before a preference change cannot update the local copy.
  const canSync = (generation = cloudSyncGeneration) =>
    storageInfo.cloudSyncEnabled !== false && generation === cloudSyncGeneration;
  let hydrateStarted = false;
  let pendingRemote: { value: T; updatedAt: string } | null = null;
  let resolvingConflict = false;
  const title = config.title ?? config.id;
  const baseKey = config.baseKey ?? `${config.localKey}:base`;
  const pendingKey = `${config.localKey}:pending`;
  const operationKey = `${config.localKey}:operation`;
  // Null means a conditional store verified that the document has no head.
  let remoteVersion: Version | null | undefined;
  async function loadRemote(generation: number) {
    const result = await transport.load();
    if (canSync(generation) && result.ok) remoteVersion = result.version;
    return result;
  }
  let localRevision = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saveGeneration = 0;
  function enqueue<R>(operation: () => Promise<R>): Promise<R> {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }
  const snapshot = (value: T): T => JSON.parse(JSON.stringify(value));

  function scheduleSave() {
    if (typeof window === "undefined" || !canSync()) return;
    clearTimeout(saveTimer);
    const generation = ++saveGeneration;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void enqueue(async () => {
        if (!canSync() || generation !== saveGeneration || pendingRemote || resolvingConflict ||
          (storageInfo.status === "synced" && samePayload(readBase(), get()))) return;
        await pushLocal();
        // An edit during the save needs one more pass; a failed save waits for
        // reconnection/manual retry instead of starting a request loop.
        if (!storageInfo.error && !pendingRemote && storageInfo.status === "local-only" &&
          saveTimer === undefined && generation === saveGeneration) scheduleSave();
      });
    }, config.saveDebounceMs ?? 500);
  }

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
    config.writeLocalTime?.(new Date().toISOString());
  }

  const syncMetaKey = `${config.localKey}:sync`;

  function readLastSynced(): string | null {
    if (config.readSyncTime) return config.readSyncTime();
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
    if (config.writeSyncTime) return config.writeSyncTime(updatedAt);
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

  function commit(next: T) {
    const prev = cached ?? readLocal();
    writeLocal(next);
    updateCache(prev, next);
  }

  function updateCache(prev: T, next: T) {
    cached = next;
    localRevision += 1;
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

  function markSynced(updatedAt: string, accepted: T, source: StorageInfo["source"] = "blob") {
    writeBase(accepted);
    writeLastSynced(updatedAt);
    setStorageInfo({
      status: samePayload(get(), accepted) ? "synced" : "local-only",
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
    if (config.readLocalTime) return config.readLocalTime();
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
      resolve: (choice) => enqueue(() => resolveConflict(choice)),
      turnOffSync: cloudSyncKey ? () => setCloudSyncEnabled(false) : undefined,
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

  // A failed response may follow a committed write. Recognize the same
  // snapshot on retry before applying any additive three-way merge again.
  function recoverPending(remote: T, updatedAt: string): boolean {
    const raw = localStorage.getItem(pendingKey);
    if (!raw) return true;
    let pending: T;
    try { pending = JSON.parse(raw); }
    catch { return true; }
    if (samePayload(pending, remote)) {
      markSynced(updatedAt, remote);
      localStorage.removeItem(pendingKey);
    } else if (!samePayload(readBase(), remote) && !samePayload(get(), remote)) {
      // The uncertain write may have committed before another writer changed
      // the document. Without server operation IDs, replaying an additive
      // delta is unsafe. Preserve both copies for explicit reconciliation.
      publishConflict(get(), remote, updatedAt);
      return false;
    }
    return true;
  }

  async function mergeIfRemoteChanged(generation: number): Promise<void> {
    const remote = await loadRemote(generation);
    if (!canSync(generation)) return;
    if (!remote.ok) throw new Error(remote.error);
    if (!remote.envelope) return;
    const remoteValue = config.normalize(remote.envelope.data);
    const remoteTs = remote.envelope.updatedAt;
    if (!recoverPending(remoteValue, remoteTs)) return;
    const value = get(); // Edits made during the read participate in the merge.
    if (samePayload(readBase(), remoteValue)) return;
    if (!samePayload(value, remoteValue)) {
      if (!config.merge) { publishConflict(value, remoteValue, remoteTs); return; }
      commit(config.merge({
        base: readBase(), local: value, remote: remoteValue,
        localUpdatedAt: readLocalTimestamp(), remoteUpdatedAt: remoteTs,
      }));
    }
    markSynced(remoteTs, remoteValue);
  }

  async function pushLocal(
    source: StorageInfo["source"] = "local",
    opts?: { skipRemoteMerge?: boolean; conflicts?: number; immediate?: boolean }
  ) {
    if (!canSync()) return;
    // Refresh/reconnect may reconcile a dirty document while typing. Keep the
    // pending idle deadline unless the user explicitly pushes or picks a copy.
    if (!opts?.immediate && saveTimer !== undefined) {
      setStorageInfo({ status: "local-only", source: "local", error: null });
      return;
    }
    const generation = saveGeneration;
    const syncGeneration = cloudSyncGeneration;
    setStorageInfo({ status: "syncing", source, error: null });
    try {
      const pendingRaw = localStorage.getItem(operationKey);
      const pending = pendingRaw ? JSON.parse(pendingRaw) as { value: T; context: SaveContext } : null;
      if (!pending && !opts?.skipRemoteMerge) await mergeIfRemoteChanged(syncGeneration);
      if (!canSync(syncGeneration) || pendingRemote) return;
      if (!pending && storageInfo.status === "synced" && samePayload(readBase(), get())) return;
      // A new keystroke during the pre-save read starts another full idle wait.
      if (!opts?.immediate && generation !== saveGeneration) {
        setStorageInfo({ status: "local-only", source: "local", error: null });
        return;
      }
      const toSave = pending ? pending.value : snapshot(get());
      const context = pending?.context ?? (remoteVersion !== undefined ? {
        operationId: crypto.randomUUID(), expected: remoteVersion, updatedAt: new Date().toISOString(),
      } : undefined);
      const revision = localRevision;
      localStorage.setItem(pendingKey, JSON.stringify(toSave));
      if (context) localStorage.setItem(operationKey, JSON.stringify({ value: toSave, context }));
      const res = await transport.save(snapshot(toSave), context);
      // Keep an unprocessed operation on disk for receipt recovery when re-enabled.
      if (!canSync(syncGeneration)) return;
      if (!res.ok && res.conflict) {
        localStorage.removeItem(operationKey);
        localStorage.removeItem(pendingKey);
        if ((opts?.conflicts ?? 0) < 3) {
          await pushLocal(source, { ...opts, conflicts: (opts?.conflicts ?? 0) + 1 });
          return;
        }
      }
      if (res.ok) {
        remoteVersion = res.version;
        localStorage.removeItem(operationKey);
        const accepted = res.value === undefined ? toSave : config.normalize(res.value);
        if (!samePayload(accepted, toSave)) {
          if (revision === localRevision && (!pending || samePayload(get(), toSave))) commit(accepted);
          else if (config.merge) commit(config.merge({
            base: toSave, local: get(), remote: accepted,
            // New local edits must win scalar conflicts with this old request.
            localUpdatedAt: res.updatedAt, remoteUpdatedAt: res.updatedAt,
          }));
          else {
            markSynced(res.updatedAt, accepted);
            localStorage.removeItem(pendingKey);
            publishConflict(get(), accepted, res.updatedAt);
            return;
          }
        }
        markSynced(res.updatedAt, accepted);
        localStorage.removeItem(pendingKey);
        if (config.afterSave) {
          try { await config.afterSave(snapshot(accepted)); }
          catch { /* Side effects must not fail persistence. */ }
        }
        return;
      }
      setStorageInfo({
        status: res.error.includes("not configured") ? "not-configured" : "error",
        source: "local", error: res.error,
      });
    } catch (err) {
      if (!canSync(syncGeneration)) return;
      markUnreachable("local", isNetworkFailure(err) ? "Offline"
        : err instanceof Error ? err.message : "Cannot reach cloud");
    }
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
    if (samePayload(prev, resolved)) return prev;
    try {
      commit(resolved);
    } catch (error) {
      if (!cloudSyncKey) throw error;
      setStorageInfo({ localSaveError: true });
      return prev;
    }
    if (canSync() && !pendingRemote && storageInfo.status !== "loading") {
      setStorageInfo({ status: "local-only", source: "local", error: null });
    }
    if (storageInfo.localSaveError) setStorageInfo({ localSaveError: false });
    scheduleSave();
    return cached!;
  }

  async function hydrate(preferCache = false): Promise<void> {
    if (typeof window === "undefined" || hydrateStarted) return;
    hydrateStarted = true;
    if (!canSync()) {
      get();
      setStorageInfo({ status: "local-only", source: "local" });
      return;
    }
    const generation = cloudSyncGeneration;
    restoreLastSynced();

    get();
    if (preferCache && hasStoredLocal()) {
      setStorageInfo({ status: "cached", source: "local", error: null });
      return;
    }
    setStorageInfo(cloudSyncKey
      ? { status: "loading", source: "local", error: null }
      : { status: "loading", error: null });
    // Resolve a lost response by replaying the persisted exact operation before
    // reading/merging newer remote state. Receipts survive other device writes.
    if (localStorage.getItem(operationKey)) {
      await pushLocal();
      if (!canSync(generation) || storageInfo.error || pendingRemote || localStorage.getItem(operationKey)) return;
    }
    const revision = localRevision;
    const hasLocal = hasStoredLocal();
    const localSource = hasLocal || cloudSyncKey ? "local" : "default";

    let status: BlobStatus;
    try {
      status = await transport.status();
    } catch (err) {
      if (!canSync(generation)) return;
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
    if (!canSync(generation)) return;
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

    let remote: Awaited<ReturnType<typeof transport.load>>;
    try {
      remote = await loadRemote(generation);
    } catch (err) {
      if (!canSync(generation)) return;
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
    if (!canSync(generation)) return;
    if (!remote.ok) {
      markUnreachable(localSource, remote.error);
      return;
    }

    if (remote.envelope) {
      const remoteValue = config.normalize(remote.envelope.data);
      const remoteTs = remote.envelope.updatedAt;

      if (!recoverPending(remoteValue, remoteTs)) return;
      if (!hasLocal && revision === localRevision) {
        commit(remoteValue);
        markSynced(remoteTs, remoteValue);
        return;
      }

      const localNow = get();
      if (samePayload(localNow, remoteValue)) {
        markSynced(remoteTs, remoteValue);
        return;
      }

      // Blob is still the copy we last synced — local edits are ours to push.
      if (samePayload(readBase(), remoteValue)) {
        await pushLocal();
        return;
      }

      if (samePayload(readBase(), localNow)) {
        commit(remoteValue);
        markSynced(remoteTs, remoteValue);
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
        commit(merged);
        markSynced(remoteTs, remoteValue);
        if (!samePayload(merged, remoteValue)) await pushLocal("local", { skipRemoteMerge: true });
        return;
      }

      publishConflict(localNow, remoteValue, remoteTs);
      return;
    }

    if (hasLocal || revision !== localRevision) {
      await pushLocal();
      return;
    }

    setStorageInfo({
      status: "synced",
      // A confirmed empty cloud document is usable during a background read.
      // Keep open editors mounted just as we do for a populated document.
      source: "blob",
      lastSyncedAt: null,
      error: null,
    });
  }

  async function resolveConflict(choice: SyncConflictChoice): Promise<void> {
    if (!canSync() || !pendingRemote || resolvingConflict) return;
    resolvingConflict = true;
    const remote = pendingRemote;
    const generation = cloudSyncGeneration;

    try {
      if (choice === "blob") {
        commit(remote.value);
        dropConflict();
        markSynced(remote.updatedAt, remote.value);
        localStorage.removeItem(pendingKey);
        localStorage.removeItem(operationKey);
        return;
      }

      dropConflict();
      await pushLocal("local", { skipRemoteMerge: true, immediate: true });
      if (canSync(generation) && storageInfo.error) {
        const error = storageInfo.error;
        publishConflict(get(), remote.value, remote.updatedAt);
        setStorageInfo({ error });
        throw new Error(error);
      }
    } finally {
      resolvingConflict = false;
    }
  }

  async function refresh(): Promise<void> {
    if (!canSync()) return;
    hydrateStarted = false;
    dropConflict();
    await hydrate();
  }

  async function pull(): Promise<T> {
    // A pull uses the same reconciliation as refresh, including local edits
    // made while the remote read is pending.
    await refresh();
    if (storageInfo.error || pendingRemote) throw new Error(storageInfo.error ?? "Үүлний зөрчлийг эхлээд шийдээрэй");
    return get();
  }

  async function push(): Promise<void> {
    if (!canSync()) return;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (storageInfo.status === "synced" && samePayload(readBase(), get())) return;
    dropConflict();
    await pushLocal("local", { immediate: true });
    if (storageInfo.error || pendingRemote) throw new Error(storageInfo.error ?? "Үүлний зөрчлийг эхлээд шийдээрэй");
  }

  function retryFromOffline() {
    if (!canSync() || resolvingConflict) return;
    if (pendingRemote || storageInfo.status === "conflict") return;
    if (storageInfo.status !== "local-only" && storageInfo.status !== "error") {
      return;
    }
    hydrateStarted = false;
    void enqueue(hydrate);
  }

  function applyCloudSyncPreference(enabled: boolean): Promise<void> {
    if (storageInfo.cloudSyncEnabled === enabled) return Promise.resolve();
    const generation = ++cloudSyncGeneration;
    saveGeneration++;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    remoteVersion = undefined;
    dropConflict();
    setStorageInfo({
      ...serverStorage,
      status: enabled ? "loading" : "local-only",
      source: "local",
      cloudSyncEnabled: enabled,
    });
    if (!enabled) return Promise.resolve();
    return enqueue(async () => {
      if (canSync(generation)) await refresh();
    });
  }

  async function setCloudSyncEnabled(enabled: boolean): Promise<void> {
    if (typeof window === "undefined" || !cloudSyncKey || storageInfo.cloudSyncEnabled === enabled) return;
    try {
      if (enabled) localStorage.setItem(cloudSyncKey, "true");
      else localStorage.removeItem(cloudSyncKey);
    } catch {
      throw new Error("Энэ төхөөрөмж дээр үүлтэй нийлүүлэх тохиргоог хадгалж чадаагүй.");
    }
    await applyCloudSyncPreference(enabled);
  }

  if (typeof window !== "undefined") {
    if (canSync()) restoreLastSynced();
    registerSyncRetry(retryFromOffline);
    if (cloudSyncKey) window.addEventListener?.("storage", (event) => {
      if (event.storageArea !== localStorage) return;
      if (event.key === cloudSyncKey || event.key === null) {
        void applyCloudSyncPreference(readCloudSyncPreference());
      }
      if (!canSync() && (event.key === config.localKey || event.key === null)) {
        const prev = get();
        const next = readLocal();
        if (!samePayload(prev, next)) updateCache(prev, next);
      }
    });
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
    hydrate: (preferCache = false) => enqueue(() => hydrate(preferCache)),
    refresh: () => enqueue(refresh),
    pull: () => enqueue(pull),
    push: () => enqueue(push),
    setCloudSyncEnabled,
    resolveConflict: (choice) => enqueue(() => resolveConflict(choice)),
  };
}
