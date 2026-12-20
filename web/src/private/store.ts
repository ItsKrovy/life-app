import { refreshDocuments } from "../lib/sync-registry";
import type { ModuleStore, ModuleStoreConfig, StorageInfo } from "@/lib/module-store-core";

export type Rows = [string, string | null][];
export type Edit = { path: string; before: unknown; after: unknown };
const stores = new Map<string, { load(text: string | null, overlay?: unknown): void; edit(): Edit | undefined; notify(): void }>();
const blob = { configured: true, connected: true };
export const getDocumentStorageStatus = async () => blob;
let documents = new Map<string, string | null>();
let changed = () => {};

export function showDocuments(rows: Rows, onChange: () => void, draft: Edit[] = []) {
  documents = new Map(rows);
  changed = onChange;
  for (const [path, store] of stores) store.load(documents.get(path) ?? null, draft.find(edit => edit.path === path)?.after);
  for (const store of stores.values()) store.notify();
  void refreshDocuments(["life-inbox/data.json", "quick-command/data.json"]);
}

export function privateDocument(path: string) {
  const text = documents.get(path);
  if (!text) return null;
  const document = JSON.parse(text);
  return document?.data ?? document;
}

export function edits(): Edit[] {
  return [...stores.values()].flatMap(store => store.edit() ?? []);
}

// Only the private build resolves @/lib/module-store here. No disk cache,
// provider transport, save-on-hydrate or background upload is installed.
export function createModuleStore<T>(config: ModuleStoreConfig<T>): ModuleStore<T> {
  const path = config.blobPath;
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  const notify = () => { for (const listener of listeners) listener(); };
  let value = config.defaultValue();
  let base = value;
  let modified = false;
  let status: StorageInfo = { privateWorkspace: true, status: "synced", source: "blob", blob, error: null, lastSyncedAt: null, cloudSyncEnabled: true };
  function load(text: string | null, overlay?: unknown) {
    const raw = text === null ? null : JSON.parse(text);
    const data = path === "state/planner.json" ? raw?.settings : raw?.data ?? raw;
    value = data == null ? config.defaultValue() : config.normalize(data);
    base = structuredClone(value);
    modified = overlay !== undefined;
    if (modified) value = config.normalize(overlay);
    status = { ...status, status: edit() ? "local-only" : "synced", lastSyncedAt: raw?.updatedAt ?? null };
  }
  function edit() {
    if (!modified) return undefined;
    if (JSON.stringify(base) !== JSON.stringify(value)) return { path, before: base, after: value };
    modified = false;
    return undefined;
  }
  if (stores.has(path)) throw new Error("duplicate_private_document");
  stores.set(path, { load, edit, notify });
  if (documents.has(path)) load(documents.get(path)!);
  const idle = async () => {};
  return {
    id: config.id, blobPath: path, subscribe, subscribeStorage: subscribe,
    get: () => value, getServer: () => value,
    getStorage: () => status, getServerStorage: () => status,
    set(next) {
      if (!documents.has(path)) throw new Error("unsupported_private_document");
      const updated = typeof next === "function" ? (next as (prev: T) => T)(value) : next;
      if (updated !== value) {
        value = updated;
        modified = true;
        status = { ...status, status: edit() ? "local-only" : "synced" };
        changed();
        notify();
      }
      return value;
    },
    hydrate: idle, refresh: idle, push: idle, pull: async () => value,
    setCloudSyncEnabled: idle, resolveConflict: idle,
  };
}
