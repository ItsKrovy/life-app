/**
 * Pending blob-vs-local conflicts. Stores pause hydrate instead of
 * overwriting the older copy; the shell dialog asks which side to keep.
 */
import { sameJson } from "./merge";

export type SyncConflictChoice = "local" | "blob";

export type SyncConflictSide = {
  updatedAt: string | null;
  sizeBytes: number;
  payload: unknown;
};

export type SyncConflict = {
  id: string;
  title: string;
  local: SyncConflictSide;
  remote: SyncConflictSide;
  resolve: (choice: SyncConflictChoice) => Promise<void>;
};

const EMPTY: SyncConflict[] = [];
const listeners = new Set<() => void>();
let conflicts: SyncConflict[] = EMPTY;

function notify() {
  listeners.forEach((listener) => listener());
}

export function subscribeConflicts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getConflicts(): SyncConflict[] {
  return conflicts;
}

export function getServerConflicts(): SyncConflict[] {
  return EMPTY;
}

export function registerConflict(conflict: SyncConflict): void {
  const rest = conflicts.filter((item) => item.id !== conflict.id);
  conflicts = [...rest, conflict];
  notify();
}

export function clearConflict(id: string): void {
  const next = conflicts.filter((item) => item.id !== id);
  if (next.length === conflicts.length) return;
  conflicts = next.length === 0 ? EMPTY : next;
  notify();
}

/** Drop top-level `updatedAt` so a timestamp-only drift is not a conflict. */
export function payloadForCompare(value: unknown): unknown {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "updatedAt" in value
  ) {
    const rest = { ...(value as Record<string, unknown>) };
    delete rest.updatedAt;
    return rest;
  }
  return value;
}

export function samePayload(a: unknown, b: unknown): boolean {
  return sameJson(payloadForCompare(a), payloadForCompare(b));
}

export function byteSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) {
    const kb = n / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatSyncTime(iso: string | null): string {
  if (!iso) return "Unknown";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function sideHints(local: SyncConflictSide, remote: SyncConflictSide) {
  const localTime = local.updatedAt ? Date.parse(local.updatedAt) : NaN;
  const remoteTime = remote.updatedAt ? Date.parse(remote.updatedAt) : NaN;
  const localNewer =
    Number.isFinite(localTime) &&
    (!Number.isFinite(remoteTime) || localTime > remoteTime);
  const remoteNewer =
    Number.isFinite(remoteTime) &&
    (!Number.isFinite(localTime) || remoteTime > localTime);

  return {
    localNewer,
    remoteNewer,
    localLarger: local.sizeBytes > remote.sizeBytes,
    remoteLarger: remote.sizeBytes > local.sizeBytes,
  };
}

export function downloadConflictCopy(
  filename: string,
  payload: unknown
): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
