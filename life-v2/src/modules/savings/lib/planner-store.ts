import { createModuleStore } from "@/lib/module-store";
import {
  getBlobStatus,
  loadPlannerStateFromBlob,
  savePlannerStateToBlob,
} from "@/lib/blob.functions";
import {
  createDefaultSettings, normalizePlannerSettings, STORAGE_KEY, TDBM_COMPOUND,
  type PlannerSettings,
} from "./defaults";
import { mergePlannerSettings } from "./merge";
export type { StorageInfo, StorageSyncStatus } from "@/lib/module-store";

const LOCAL_META_KEY = "mnt-planner-meta-v1";
const LAST_SYNCED_KEY = "life:savings-last-synced-v1";
const TDBM_MIGRATION_KEY = "life:savings-tdbm-compound-v1";

// Retain Savings' existing cache keys and cloud { updatedAt, settings }
// envelope while sharing the acknowledgement and operation ordering rules.
const store = createModuleStore<PlannerSettings>({
  id: "savings",
  title: "Savings",
  blobPath: "state/planner.json",
  localKey: STORAGE_KEY,
  baseKey: "life:savings-base-v1",
  defaultValue: createDefaultSettings,
  normalize: normalizePlannerSettings,
  merge: mergePlannerSettings,
  readSyncTime: () => typeof window === "undefined" ? null : localStorage.getItem(LAST_SYNCED_KEY),
  writeSyncTime: (time) => localStorage.setItem(LAST_SYNCED_KEY, time),
  readLocalTime: () => {
    try { return JSON.parse(localStorage.getItem(LOCAL_META_KEY) ?? "null")?.updatedAt ?? null; }
    catch { return null; }
  },
  writeLocalTime: (time) => localStorage.setItem(LOCAL_META_KEY, JSON.stringify({ updatedAt: time })),
  transport: {
    status: () => getBlobStatus(),
    load: async () => {
      const result = await loadPlannerStateFromBlob();
      if (!result.ok) return result;
      if (!result.envelope) return { ok: true, envelope: null, version: result.version };
      return { ok: true, version: result.version, envelope: {
        data: result.envelope.settings, updatedAt: result.envelope.updatedAt,
      } };
    },
    save: (value, context) => savePlannerStateToBlob({ data: context ? { settings: value, context } : value }),
  },
  afterSave: (accepted) => {
    if (accepted.productId === TDBM_COMPOUND.productId) {
      localStorage.setItem(TDBM_MIGRATION_KEY, "1");
    }
  },
});

export const getPlannerSnapshot = store.get;
export const getServerPlannerSnapshot = store.getServer;
export const subscribePlanner = store.subscribe;
export const getStorageInfo = store.getStorage;
export const getServerStorageInfo = store.getServerStorage;
export const subscribeStorageInfo = store.subscribeStorage;
export const resolvePlannerConflict = store.resolveConflict;

export function setPlannerSettings(next: PlannerSettings | ((prev: PlannerSettings) => PlannerSettings)): void {
  const prev = store.get();
  const updated = typeof next === "function" ? next(prev) : next;
  if (updated !== prev) store.set(updated);
}

export function patchPlannerSettings(partial: Partial<PlannerSettings>): void {
  setPlannerSettings((settings) => ({ ...settings, ...partial }));
}

async function persistMigration() {
  if (typeof window === "undefined" || localStorage.getItem(TDBM_MIGRATION_KEY) === "1") return;
  if (store.getStorage().status !== "synced" || store.get().productId !== TDBM_COMPOUND.productId) return;
  try { await store.push(); } catch { /* Dirty state remains retryable. */ }
}

export async function hydratePlannerFromCloud(): Promise<void> {
  await store.hydrate();
  await persistMigration();
}

export async function refreshCloudSync(): Promise<void> {
  await store.refresh();
  await persistMigration();
}
