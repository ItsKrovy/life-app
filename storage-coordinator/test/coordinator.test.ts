import { env, exports } from "cloudflare:workers";
import { reset, runInDurableObject, runDurableObjectAlarm, evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Providers } from "../src/providers";
import { replicaKey, type Commit, type Snapshot, type Provider } from "../src/protocol";

const blobs = new Map<string, Snapshot>();
const database = new Map<string, Snapshot>();
let failBlob = false; let failDatabase = false;
const key = (s: Snapshot) => replicaKey("test", s);
const request = (expected: Snapshot | null = null, payload: unknown = { value: 1 }): Commit => ({
  pathname: "state/planner.json", operationId: crypto.randomUUID(),
  expected: expected ? { generation: expected.generation, revision: expected.revision } : null,
  payload, deleted: false, updatedAt: "2026-09-26T00:00:00.000Z", source: "bootstrap",
});
const stub = () => env.DOCUMENTS.get(env.DOCUMENTS.newUniqueId());
beforeEach(() => {
  blobs.clear(); database.clear(); failBlob = false; failDatabase = false;
  vi.spyOn(Providers.prototype, "write").mockImplementation(async (p: Provider, s: Snapshot) => {
    if (p === "blob" ? failBlob : failDatabase) throw new Error("provider unavailable");
    (p === "blob" ? blobs : database).set(key(s), structuredClone(s));
  });
  vi.spyOn(Providers.prototype, "read").mockImplementation(async (p: Provider, s: Snapshot) => {
    if (p === "blob" ? failBlob : failDatabase) throw new Error("provider unavailable");
    const copy = (p === "blob" ? blobs : database).get(key(s));
    if (!copy) throw new Error("missing");
    return structuredClone(copy);
  });
});
afterEach(async () => { vi.restoreAllMocks(); await reset(); });
async function due(s: ReturnType<typeof stub>) {
  await runInDurableObject(s, async (_instance, state) => {
    state.storage.sql.exec("UPDATE jobs SET next_at = 0");
    await state.storage.setAlarm(Date.now() + 60_000);
  });
  await runDurableObjectAlarm(s);
}

it("stages Blob first, commits a receipt and durable backlog, then mirrors in the alarm", async () => {
  const s = stub(); const input = request();
  const accepted = await s.commit(input);
  expect(blobs.size).toBe(1); expect(database.size).toBe(0);
  expect((await s.read()).source).toBe("blob");
  expect((await s.status()).pending).toHaveLength(1);
  await due(s);
  expect(database.size).toBe(1);
  expect((await s.status()).state).toBe("replicated");
  expect(await s.commit(input)).toEqual(accepted);
});

it("keeps acceptance and retry state across eviction and a lost response", async () => {
  const s = stub(); const first = request();
  const old = await s.commit(first);
  await s.commit(request(old.snapshot, { value: 2 }));
  await evictDurableObject(s);
  expect(await s.commit(first)).toEqual(old);
  expect((await s.read()).snapshot?.revision).toBe(2);
  await due(s); expect((await s.status()).state).toBe("replicated");
});

it("rejects simultaneous stale writers and reused operation IDs", async () => {
  const s = stub();
  const initial = (await s.commit(request())).snapshot;
  const a = request(initial, { value: "a" }); const b = request(initial, { value: "b" });
  const results = await Promise.allSettled([s.commit(a), s.commit(b)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect((await s.read()).snapshot?.revision).toBe(2);
  const winner = results[0].status === "fulfilled" ? a : b;
  await expect(Promise.resolve(s.commit({ ...winner, payload: "different" }))).rejects.toThrow("operation_reused");
});

it("uses Supabase for Blob write failures and repairs Blob before preferring it", async () => {
  const s = stub(); failBlob = true;
  await s.commit(request());
  expect((await s.read()).source).toBe("supabase");
  failBlob = false;
  expect((await s.read()).source).toBe("supabase");
  await due(s);
  expect((await s.read()).source).toBe("blob");
});

it("never returns stale Supabase data when the latest Blob copy is unavailable", async () => {
  const s = stub(); const old = (await s.commit(request())).snapshot;
  await due(s);
  const latest = (await s.commit(request(old, { value: 2 }))).snapshot;
  failBlob = true; failDatabase = true;
  expect((await s.read()).snapshot).toEqual(latest);
  expect((await s.read()).source).toBe("recovery");
  await expect(Promise.resolve(s.commit(request(latest)))).rejects.toThrow("no_provider_accepted");
  expect((await s.read()).snapshot).toEqual(latest);
});

it("retains tombstones and rejects writes from an obsolete authority generation", async () => {
  const s = stub(); const old = (await s.commit(request())).snapshot;
  const deletion = { ...request(old, null), deleted: true };
  const deleted = (await s.commit(deletion)).snapshot;
  await due(s); await evictDurableObject(s);
  expect((await s.read()).snapshot?.deleted).toBe(true);
  await expect(Promise.resolve(s.commit({ ...request(deleted), expected: { generation: "obsolete", revision: deleted.revision } }))).rejects.toThrow("revision_conflict");
  await expect(Promise.resolve(s.commit(request(old)))).rejects.toThrow("revision_conflict");
});

it("retains and reschedules failed replication beyond platform retries", async () => {
  const s = stub(); await s.commit(request()); failDatabase = true;
  for (let i = 0; i < 8; i++) await due(s);
  expect((await s.status()).pending[0].attempts).toBe(8);
  await evictDurableObject(s); failDatabase = false; await due(s);
  expect((await s.status()).state).toBe("replicated");
});

it("denies unauthenticated HTTP access before reading documents", async () => {
  const response = await exports.default.fetch("https://coordinator.test/document?pathname=spend/data.json");
  expect([401, 503]).toContain(response.status);
});
