/**
 * 3-way merge helpers for module documents.
 *
 * `base` is the last copy both sides agreed on (last successful Blob sync).
 * Without it, collections union by id and scalars take the newer document.
 */

export function sameJson(a: unknown, b: unknown): boolean {
  // Postgres jsonb reorders object keys. Compare JSON content, including nested
  // rows, so a Supabase fallback is equal to the copy accepted from Blob/UI.
  const encode = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const record = item as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  });
  return encode(a) === encode(b);
}

export type MergeItem = { id: string };

export type NewerSide = "local" | "remote";

export function newerSide(
  localUpdatedAt: string | null | undefined,
  remoteUpdatedAt: string | null | undefined
): NewerSide {
  const localTime = localUpdatedAt ? Date.parse(localUpdatedAt) : NaN;
  const remoteTime = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : NaN;
  if (Number.isFinite(localTime) && Number.isFinite(remoteTime)) {
    return localTime >= remoteTime ? "local" : "remote";
  }
  if (Number.isFinite(localTime)) return "local";
  return "remote";
}

/**
 * Last-write-wins for a single field.
 * Unchanged on one side → take the other. Both changed → `newer`.
 */
export function pickScalar<T>(
  base: T | undefined,
  local: T,
  remote: T,
  newer: NewerSide
): T {
  if (sameJson(local, remote)) return local;
  if (base !== undefined && sameJson(local, base)) return remote;
  if (base !== undefined && sameJson(remote, base)) return local;
  return newer === "local" ? local : remote;
}

/** CRDT-style counter: base + local-delta + remote-delta. */
export function mergeAdditiveNumber(
  base: number | null | undefined,
  local: number,
  remote: number
): number {
  const origin = typeof base === "number" && Number.isFinite(base) ? base : 0;
  const left = Number.isFinite(local) ? local : origin;
  const right = Number.isFinite(remote) ? remote : origin;
  return Math.max(0, origin + (left - origin) + (right - origin));
}

function orderMerged<T>(
  merged: T[],
  local: T[],
  remote: T[],
  keyOf: (item: T) => string
): T[] {
  const byKey = new Map(merged.map((item) => [keyOf(item), item]));
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of remote) {
    const key = keyOf(item);
    const next = byKey.get(key);
    if (next && !seen.has(key)) {
      result.push(next);
      seen.add(key);
    }
  }
  for (const item of local) {
    const key = keyOf(item);
    const next = byKey.get(key);
    if (next && !seen.has(key)) {
      result.push(next);
      seen.add(key);
    }
  }
  return result;
}

/**
 * 3-way merge of keyed rows.
 *
 * - Added on either side → keep
 * - Deleted on one side, unchanged on the other → drop
 * - Deleted on one side, edited on the other → keep the edit
 * - Edited on both sides → `newer`
 * - `base == null` → union (upgrade path; cannot see deletes)
 */
export function mergeByKey<T>(
  base: T[] | null | undefined,
  local: T[],
  remote: T[],
  newer: NewerSide,
  keyOf: (item: T) => string
): T[] {
  const baseMap = new Map((base ?? []).map((item) => [keyOf(item), item]));
  const localMap = new Map(local.map((item) => [keyOf(item), item]));
  const remoteMap = new Map(remote.map((item) => [keyOf(item), item]));
  const keys = new Set<string>([
    ...baseMap.keys(),
    ...localMap.keys(),
    ...remoteMap.keys(),
  ]);
  const out: T[] = [];

  for (const key of keys) {
    const ancestor = baseMap.get(key);
    const left = localMap.get(key);
    const right = remoteMap.get(key);

    if (!ancestor) {
      if (left && right) {
        out.push(sameJson(left, right) || newer === "local" ? left : right);
      } else if (left) {
        out.push(left);
      } else if (right) {
        out.push(right);
      }
      continue;
    }

    if (!left && !right) continue;

    if (!left) {
      if (right && !sameJson(right, ancestor)) out.push(right);
      continue;
    }

    if (!right) {
      if (!sameJson(left, ancestor)) out.push(left);
      continue;
    }

    const localChanged = !sameJson(left, ancestor);
    const remoteChanged = !sameJson(right, ancestor);
    if (localChanged && !remoteChanged) out.push(left);
    else if (!localChanged && remoteChanged) out.push(right);
    else if (localChanged && remoteChanged) {
      out.push(newer === "local" ? left : right);
    } else {
      out.push(left);
    }
  }

  return orderMerged(out, local, remote, keyOf);
}

export function mergeById<T extends MergeItem>(
  base: T[] | null | undefined,
  local: T[],
  remote: T[],
  newer: NewerSide
): T[] {
  return mergeByKey(base, local, remote, newer, (item) => item.id);
}

export type MergeArgs<T> = {
  base: T | null;
  local: T;
  remote: T;
  localUpdatedAt: string | null;
  remoteUpdatedAt: string | null;
};
