import { registerDocumentRefresh } from "./sync-registry";
import { getBlobStatus, loadJsonBlob, saveJsonBlob } from "@/lib/blob.functions";
import { isNetworkFailure, registerSyncRetry } from "@/lib/offline";
import { createStore, type ModuleStoreConfig } from "./module-store-core";
import type { BlobStatus } from "./blob.functions";
export type { ModuleStore, ModuleStoreConfig, StorageInfo, StorageSyncStatus } from "./module-store-core";

let pendingStatus: Promise<BlobStatus> | undefined;
export function getDocumentStorageStatus(): Promise<BlobStatus> {
  // A refresh hydrates several modules together. Share their preflight without
  // caching reachability or sharing authenticated work across server requests.
  if (typeof window === "undefined") return getBlobStatus();
  return pendingStatus ??= getBlobStatus().finally(() => { pendingStatus = undefined; });
}

export function createModuleStore<T>(config: ModuleStoreConfig<T>) {
  const store = createStore<T>(config, config.transport ?? {
    status: getDocumentStorageStatus,
    load: async () => {
      const result = await loadJsonBlob({ data: { pathname: config.blobPath } });
      if (!result.ok) return result;
      if (!result.envelope) return { ok: true, envelope: null, version: result.version };
      return { ok: true, version: result.version, envelope: {
        updatedAt: result.envelope.updatedAt,
        data: config.normalize(result.envelope.data),
      } };
    },
    save: async (value, context) => {
      const result = await saveJsonBlob({ data: { pathname: config.blobPath, value, context } });
      if (!result.ok) return result;
      return { ...result, value: result.value === undefined ? undefined : config.normalize(result.value) };
    },
  }, registerSyncRetry, isNetworkFailure);
  if (typeof window !== "undefined") registerDocumentRefresh(config.blobPath, async () => {
    const { status, cloudSyncEnabled } = store.getStorage();
    if (cloudSyncEnabled === false || status === "conflict") return;
    // Reuse an initial cloud read already queued by module hydration.
    if (status === "boot" || status === "loading") await store.hydrate();
    else await store.refresh();
  });
  return store;
}
