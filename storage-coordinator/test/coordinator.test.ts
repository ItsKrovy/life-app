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

it("rejects ordinary commits during bootstrap without writing providers", async () => {
  const s = stub();
  await expect(Promise.resolve(s.commit({ ...request(), source: "ui" }))).rejects.toThrow("bootstrap_only");
  expect(blobs.size + database.size).toBe(0);
});

it("returns safe provider diagnostics over HTTP and leaves no committed head", async () => {
  const s = stub();
  vi.mocked(Providers.prototype.write).mockImplementation(async p => {
    throw new Error(p === "blob" ? "blob_not_configured" : "replica_http_401:unauthorized");
  });
  const response = await s.fetch("https://coordinator.internal/commit", { method: "POST", body: JSON.stringify(request()) });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "no_provider_accepted", providers: {
    blob: "blob_not_configured", supabase: "replica_http_401:unauthorized" } });
  expect((await s.status()).version).toBeNull();
});

it("bootstrap preserves legacy log ordering exactly for hash verification", async () => {
  const s = stub();
  const payload = { data: { entries: [{ id: "old", at: "2020-01-01" }, { id: "new", at: "2026-01-01" }] } };
  const result = await s.commit({ ...request(null, payload), pathname: "spend/logs.json" });
  expect(result.snapshot.payload).toEqual(payload);
});

it("Supabase bootstrap skips Blob reads/writes and retains deferred repair across eviction", async () => {
  const s = stub();
  const bootstrapEnv = async () => runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "bootstrap", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  await bootstrapEnv();
  await s.commit({ ...request(), operationId: `bootstrap-${crypto.randomUUID()}` });
  expect(blobs.size).toBe(0);
  expect((await s.read()).source).toBe("supabase");
  expect(vi.mocked(Providers.prototype.read).mock.calls.some(([p]) => p === "blob")).toBe(false);
  await due(s);
  expect(blobs.size).toBe(0);
  expect((await s.status()).pending.map(j => j.provider)).toEqual(["blob"]);
  await evictDurableObject(s); await bootstrapEnv();
  expect((await s.status()).pending.map(j => j.provider)).toEqual(["blob"]);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "bootstrap", BOOTSTRAP_PROVIDER: "blob" } });
  });
  await due(s);
  expect((await s.status()).state).toBe("replicated");
  expect((await s.read()).source).toBe("blob");
});

it("live mode rejects bootstrap and retries durable spend effects without repeating the commit", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  await expect(Promise.resolve(s.commit(request()))).rejects.toThrow("bootstrap_disabled");
  const effect = vi.spyOn(Providers.prototype, "effect").mockRejectedValueOnce(new Error("temporary failure"))
    .mockResolvedValue(undefined);
  const input = { ...request(), pathname: "spend/data.json", source: "sms" as const };
  const accepted = await s.commit(input);
  await due(s);
  expect((await s.status()).pending.some(j => j.provider === "effects")).toBe(true);
  expect(await s.commit(input)).toEqual(accepted);
  await due(s);
  expect((await s.status()).pending).toEqual([]);
  expect(effect).toHaveBeenCalledTimes(2);
  expect((await s.read()).snapshot?.revision).toBe(1);
});

it("live reads and repairs Blob first even when Supabase bootstrap settings remain", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "bootstrap", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  await s.commit({ ...request(), operationId: `bootstrap-${crypto.randomUUID()}` });
  expect(blobs.size).toBe(0);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  vi.mocked(Providers.prototype.read).mockClear();
  expect((await s.read()).source).toBe("supabase");
  expect(vi.mocked(Providers.prototype.read).mock.calls.map(([p]) => p)).toEqual(["blob", "supabase"]);
  await due(s);
  expect(blobs.size).toBe(1);
  expect((await s.read()).source).toBe("blob");
  expect((await s.status()).pending).toEqual([]);
});

it("HTTP document endpoint returns a new 3600 expense from Supabase when Blob fails", async () => {
  const pathname = "spend/data.json";
  const s = env.DOCUMENTS.getByName(pathname);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  failBlob = true;
  const headers = { authorization: `Bearer ${env.COORDINATOR_SECRET}`, "content-type": "application/json" };
  const input = { ...request(null, { data: { expenses: [{ id: "expense-3600", amount: 3600 }] } }),
    pathname, source: "ui" };
  const write = await exports.default.fetch("https://coordinator.test/commit", {
    method: "POST", headers, body: JSON.stringify(input),
  });
  expect(write.status).toBe(200);
  const { snapshot } = await write.json() as { snapshot: Snapshot };
  const response = await exports.default.fetch(`https://coordinator.test/document?pathname=${pathname}`, { headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ source: "supabase", snapshot });
  expect(snapshot.payload).toEqual(input.payload);
  expect(blobs.size).toBe(0);
  expect(database.size).toBe(1);
});
