import { DOCUMENT_PATHS, ELECTRICITY_DATA_PATH, LIFE_INBOX_DATA_PATH, QUICK_COMMAND_DATA_PATH, type Commit, type Snapshot, type Version } from "./storage-protocol";
import { SPEND_STEAM_WISHLIST_PATH } from "@/modules/spend/lib/paths";
import { AI_DATA_PATH } from "@/modules/ai/lib/types";
import { syntheticEnvironment } from "./synthetic-environment.server";

const initializeOnFirstRead = new Set([
  "status/data.json", "movies/data.json", "finance/data.json", "notes/data.json",
  "fasting/data.json", "gaming/data.json", AI_DATA_PATH, SPEND_STEAM_WISHLIST_PATH, ELECTRICITY_DATA_PATH,
  LIFE_INBOX_DATA_PATH, QUICK_COMMAND_DATA_PATH,
]);

// Transfer reads must never create a missing document or turn a missing
// previously migrated head into an empty replacement.
export function canBeUninitialized(pathname: string) {
  return initializeOnFirstRead.has(pathname);
}

export type SaveContext = { operationId: string; expected: Version | null; updatedAt: string };
export class RevisionConflict extends Error {
  constructor() { super("Another device changed this document. Refresh and retry your edit."); }
}
export function coordinatorEnabled() {
  return !syntheticEnvironment() && process.env.DOCUMENT_STORAGE === "coordinator";
}
export function documentsConfigured() {
  return coordinatorEnabled()
    ? Boolean(process.env.COORDINATOR_URL && process.env.COORDINATOR_SECRET)
    : Boolean(process.env.DATABASE_URL);
}
export async function coordinatorRequest<T>(path: string, body?: unknown): Promise<T> {
  if (syntheticEnvironment()) throw new Error("The synthetic environment cannot use a storage coordinator");
  const base = process.env.COORDINATOR_URL;
  const secret = process.env.COORDINATOR_SECRET;
  if (!base || !secret) throw new Error("Coordinator not configured");
  const url = new URL(path, base);
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
    throw new Error("Coordinator requires HTTPS");
  }
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST", redirect: "error", cache: "no-store",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string; providers?: Record<string, string> };
    if (response.status === 409 && result.error === "revision_conflict") throw new RevisionConflict();
    const details = result.providers ? `; ${JSON.stringify(result.providers)}` : "";
    throw new Error(`Storage request failed (${response.status}: ${result.error ?? "unavailable"}${details})`);
  }
  return response.json() as Promise<T>;
}
export async function readCoordinatedHead(pathname: string): Promise<Snapshot | null> {
  if (!DOCUMENT_PATHS.has(pathname)) throw new Error("Document path is not registered for replication");
  const result = await coordinatorRequest<{ snapshot: Snapshot | null }>(`/document?pathname=${encodeURIComponent(pathname)}`);
  return result.snapshot;
}
export async function readCoordinated(pathname: string): Promise<Snapshot> {
  const snapshot = await readCoordinatedHead(pathname);
  // New module namespaces have no legacy documents to migrate. Initialize only
  // an absent head; a concurrent creator wins via the normal revision check.
  if (!snapshot && canBeUninitialized(pathname)) {
    try {
      return await commitCoordinated({ pathname, operationId: crypto.randomUUID(), expected: null,
        payload: null, deleted: true, updatedAt: new Date().toISOString(), source: "system" });
    } catch (error) {
      if (!(error instanceof RevisionConflict)) throw error;
      return readCoordinated(pathname);
    }
  }
  if (!snapshot) throw new Error("Document has not been migrated; refusing an empty replacement");
  return snapshot;
}
export async function commitCoordinated(input: Commit): Promise<Snapshot> {
  // A timeout can follow a successful commit. Repeat this exact operation once;
  // never generate another ID or fall back to an independent database write.
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const snapshot = (await coordinatorRequest<{ snapshot: Snapshot }>("/commit", input)).snapshot;
      // The coordinator's durable effects job publishes changes, including
      // after a lost response or temporary Pusher outage.
      return snapshot;
    }
    catch (error) { if (error instanceof RevisionConflict) throw error; last = error; }
  }
  throw last;
}
