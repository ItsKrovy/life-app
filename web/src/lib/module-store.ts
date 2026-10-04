import { registerDocumentRefresh, requestSync } from "./sync-registry";
import { getBlobStatus, loadJsonBlob, saveJsonBlob } from "@/lib/blob.functions";
import { isNetworkFailure, registerSyncRetry } from "@/lib/offline";
import { createStore, type ModuleStoreConfig } from "./module-store-core";
export type { ModuleStore, ModuleStoreConfig, StorageInfo, StorageSyncStatus } from "./module-store-core";

export function createModuleStore<T>(config: ModuleStoreConfig<T>) {
  const store = createStore<T>(config, config.transport ?? {
    status: () => getBlobStatus(),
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
    const status = store.getStorage().status;
    if (status === "conflict") return;
    // Reuse an initial cloud read already queued by module hydration.
    if (status === "boot" || status === "loading") await store.hydrate();
    else await store.refresh();
  });
  return {
    ...store,
    set: (next: T | ((prev: T) => T)) => {
      const value = store.set(next);
      requestSync();
      return value;
    },
    push: async () => {
      try { await store.push(); }
      finally { requestSync(); }
    },
    pull: async () => {
      try { return await store.pull(); }
      finally { requestSync(); }
    },
  };
}
