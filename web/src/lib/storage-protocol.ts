import { SPEND_STEAM_WISHLIST_PATH } from "../modules/spend/lib/paths";
import { SALARY_LOGS_PATH } from "../modules/spend/lib/salary-logs";
import { AI_DATA_PATH } from "../modules/ai/lib/types";

export const ELECTRICITY_DATA_PATH = "electricity/data.json";
export const LIFE_INBOX_DATA_PATH = "life-inbox/data.json";
export const QUICK_COMMAND_DATA_PATH = "quick-command/data.json";

// Private immutable copies are reachable only through the server's storage
// protocol. Never register them for the general-purpose browser document API.
export const isBankSwitchBackup = (path: unknown): path is string =>
  typeof path === "string" && /^spend\/bank-switch\/[a-f0-9]{64}\/data\.json$/.test(path);

export const DOCUMENT_PATHS = new Set([
  "spend/data.json", "spend/summary.json", "spend/logs.json",
  SALARY_LOGS_PATH, SPEND_STEAM_WISHLIST_PATH,
  AI_DATA_PATH,
  ELECTRICITY_DATA_PATH,
  LIFE_INBOX_DATA_PATH, QUICK_COMMAND_DATA_PATH,
  "gaming/data.json",
  "state/planner.json", "subscriptions/data.json", "status/data.json", "finance/data.json", "desktop/data.json",
]);

export type Version = { generation: string; revision: number };
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type Snapshot = Version & {
  pathname: string;
  payload: JsonValue;
  deleted: boolean;
  hash: string;
  updatedAt: string;
  operationId: string;
};
export type Commit = {
  pathname: string;
  operationId: string;
  expected: Version | null;
  payload: unknown;
  deleted: boolean;
  updatedAt: string;
  source?: "ui" | "sms" | "system" | "bootstrap";
};
export type Receipt = { requestHash: string; snapshot: Snapshot };
export type Pending = { snapshot: Snapshot; attempts: number; since: number; nextAt: number };
export type Provider = "d1" | "blob" | "supabase";

export class ProtocolError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export function validateCommit(input: unknown): Commit {
  if (!input || typeof input !== "object") throw new ProtocolError(400, "invalid_request");
  const c = input as Commit;
  if ((!DOCUMENT_PATHS.has(c.pathname) && !isBankSwitchBackup(c.pathname)) ||
      (isBankSwitchBackup(c.pathname) && (c.deleted || c.expected !== null || c.source !== "system")) || !/^[a-zA-Z0-9_-]{16,100}$/.test(c.operationId) ||
      typeof c.updatedAt !== "string" || !Number.isFinite(Date.parse(c.updatedAt)) ||
      (c.source !== undefined && !["ui", "sms", "system", "bootstrap"].includes(c.source)) ||
      typeof c.deleted !== "boolean" || c.payload === undefined ||
      (c.deleted && c.payload !== null) ||
      (c.expected !== null && (!c.expected ||
        typeof c.expected.generation !== "string" || !c.expected.generation ||
        !Number.isSafeInteger(c.expected.revision) || c.expected.revision < 1))) {
    throw new ProtocolError(400, "invalid_request");
  }
  return { pathname: c.pathname, operationId: c.operationId, expected: c.expected,
    payload: c.payload, deleted: c.deleted, updatedAt: c.updatedAt, source: c.source ?? "system" };
}

// JSON canonicalization makes hashes independent of object key order.
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new ProtocolError(400, "invalid_json");
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(k => `${JSON.stringify(k)}:${canonical(record[k])}`).join(",")}}`;
}

export async function hash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export function matches(head: Version | null, expected: Version | null): boolean {
  return head === null ? expected === null : expected !== null &&
    head.generation === expected.generation && head.revision === expected.revision;
}

export async function validReplica(value: unknown, expected: Snapshot): Promise<boolean> {
  if (!value || typeof value !== "object") return false;
  const s = value as Snapshot;
  return matches(s, expected) && s.pathname === expected.pathname &&
    s.operationId === expected.operationId && s.updatedAt === expected.updatedAt &&
    s.deleted === expected.deleted && s.hash === expected.hash &&
    await hash({ payload: s.payload, deleted: s.deleted }) === expected.hash;
}

export function replicaKey(namespace: string, snapshot: Snapshot): string {
  return `life-replicas/${namespace}/${encodeURIComponent(snapshot.pathname)}/${snapshot.generation}/${snapshot.revision}-${snapshot.operationId}-${snapshot.hash}.json`;
}

export function retryDelay(attempt: number, random = Math.random()): number {
  const base = [5_000, 15_000, 30_000][attempt - 1] ?? Math.min(300_000, 30_000 * 2 ** Math.min(attempt - 3, 8));
  return Math.round(base * (0.8 + random * 0.4));
}

/** Preserve log IDs on whole-document saves, including older web clients. */
export function unionLogPayload(previous: unknown, incoming: unknown): unknown {
  type Entry = { id: string; at: string; [key: string]: unknown };
  type Envelope = { updatedAt: string; data: { entries: Entry[]; updatedAt: string; version: number } };
  const next = incoming as Envelope;
  const old = previous as Envelope | null;
  if (!next?.data || !Array.isArray(next.data.entries)) throw new ProtocolError(400, "invalid_request");
  const byId = new Map<string, Entry>();
  for (const entry of old?.data?.entries ?? []) byId.set(entry.id, entry);
  for (const entry of next.data.entries) {
    if (typeof entry.id !== "string" || typeof entry.at !== "string") throw new ProtocolError(400, "invalid_request");
    const existing = byId.get(entry.id);
    if (!existing || entry.at >= existing.at) byId.set(entry.id, entry);
  }
  return { ...next, data: { ...next.data, entries: [...byId.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)) } };
}
