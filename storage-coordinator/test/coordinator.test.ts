import { env, exports } from "cloudflare:workers";
import { reset, runInDurableObject, runDurableObjectAlarm, evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Providers } from "../src/providers";
import { replicaKey, type Commit, type Snapshot, type Provider } from "../src/protocol";
import { SPEND_BLOB_PATH } from "../../web/src/modules/spend/lib/paths";
import { trackingStateFromPayload } from "../../web/src/modules/spend/lib/tracking-state";

const blobs = new Map<string, Snapshot>();
const database = new Map<string, Snapshot>();
const d1 = new Map<string, Snapshot>();
const replicas = { d1, blob: blobs, supabase: database };
let failD1 = false;
let failBlob = false; let failDatabase = false;
const providerFailed = (provider: Provider) => ({ d1: failD1, blob: failBlob, supabase: failDatabase })[provider];
const key = (s: Snapshot) => replicaKey("test", s);
const request = (expected: Snapshot | null = null, payload: unknown = { value: 1 }): Commit => ({
  pathname: "state/planner.json", operationId: crypto.randomUUID(),
  expected: expected ? { generation: expected.generation, revision: expected.revision } : null,
  payload, deleted: false, updatedAt: "2026-09-26T00:00:00.000Z", source: "bootstrap",
});
const stub = () => env.DOCUMENTS.get(env.DOCUMENTS.newUniqueId());
beforeEach(() => {
  blobs.clear(); database.clear(); d1.clear();
  failD1 = false; failBlob = false; failDatabase = false;
  vi.spyOn(Providers.prototype, "write").mockImplementation(async (p: Provider, s: Snapshot) => {
    if (providerFailed(p)) throw new Error("provider unavailable");
    replicas[p].set(key(s), structuredClone(s));
  });
  vi.spyOn(Providers.prototype, "read").mockImplementation(async (p: Provider, s: Snapshot) => {
    if (providerFailed(p)) throw new Error("provider unavailable");
    const copy = replicas[p].get(key(s));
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
async function expireVerification(s: ReturnType<typeof stub>) {
  await runInDurableObject(s, (_instance, state) => {
    state.storage.sql.exec("DELETE FROM state WHERE key = ?", "verifiedRead");
  });
}

it("stages Blob first, commits a receipt and durable backlog, then mirrors in the alarm", async () => {
  const s = stub(); const input = request();
  const accepted = await s.commit(input);
  expect(blobs.size).toBe(1); expect(database.size).toBe(0);
  expect((await s.read()).source).toBe("cache");
  expect(Providers.prototype.read).not.toHaveBeenCalled();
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

it("binds expense tracking actions to genuine Spend state transitions across unrelated edits", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  const spend = (expected: Snapshot | null, enabled: boolean, extra: object = {}): Commit => ({
    ...request(expected, { data: { settings: { trackingEnabled: enabled }, ...extra },
      lifeTrackingState: { operationId: crypto.randomUUID(), effectiveAt: "2026-09-26T00:00:00.000Z" } }),
    pathname: SPEND_BLOB_PATH, source: "ui",
  });
  const initial = (await s.commit(spend(null, true))).snapshot;
  expect(trackingStateFromPayload(initial.payload)).toBeNull();
  const disable = spend(initial, false);
  const paused = (await s.commit(disable)).snapshot;
  const state = trackingStateFromPayload(paused.payload)!;
  expect(state.operationId).toBe(disable.operationId);
  const sms = (await s.commit({ ...spend(paused, false, { bankTransactions: [{ id: "sms" }] }), source: "sms" })).snapshot;
  expect(trackingStateFromPayload(sms.payload)).toEqual(state);
  const enable = spend(sms, true);
  const active = (await s.commit(enable)).snapshot;
  expect(trackingStateFromPayload(active.payload)?.operationId).toBe(enable.operationId);
  const nextPause = spend(active, false);
  expect(trackingStateFromPayload((await s.commit(nextPause)).snapshot.payload)?.operationId).toBe(nextPause.operationId);
  expect(await s.commit(disable)).toEqual({ snapshot: paused, state: "durablyAccepted" });
});

it("uses Supabase for Blob write failures and repairs Blob before preferring it", async () => {
  const s = stub(); failBlob = true;
  await s.commit(request());
  await expireVerification(s);
  expect((await s.read()).source).toBe("supabase");
  failBlob = false;
  await expireVerification(s);
  expect((await s.read()).source).toBe("supabase");
  await due(s);
  await expireVerification(s);
  expect((await s.read()).source).toBe("blob");
});

it("never returns stale Supabase data when the latest Blob copy is unavailable", async () => {
  const s = stub(); const old = (await s.commit(request())).snapshot;
  await due(s);
  const latest = (await s.commit(request(old, { value: 2 }))).snapshot;
  failBlob = true; failDatabase = true;
  await expireVerification(s);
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

it("initializes the electricity document and retries delivery of the committed reading", async () => {
  const pathname = "electricity/data.json";
  const s = env.DOCUMENTS.getByName(pathname);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  const effect = vi.spyOn(Providers.prototype, "effect").mockResolvedValue(undefined);
  const auth = { authorization: `Bearer ${env.COORDINATOR_SECRET}` };
  const read = async () => {
    const response = await exports.default.fetch(`https://coordinator.test/document?pathname=${encodeURIComponent(pathname)}`, { headers: auth });
    expect(response.status).toBe(200);
    return (await response.json<{ snapshot: Snapshot | null }>()).snapshot;
  };
  const post = async (input: Commit) => {
    const response = await exports.default.fetch("https://coordinator.test/commit", {
      method: "POST", headers: auth, body: JSON.stringify(input),
    });
    expect(response.status).toBe(200);
    return (await response.json<{ snapshot: Snapshot }>()).snapshot;
  };

  expect(await read()).toBeNull();
  const initial = await post({ ...request(null, null), pathname, deleted: true, source: "system" });
  await due(s);
  effect.mockClear();

  const input = { ...request(initial, { updatedAt: initial.updatedAt, data: {
    version: 1, updatedAt: initial.updatedAt,
    series: [{ id: "household", readings: [{ id: "baseline", date: "2026-09-26", kwh: 123.4 }] }],
  } }), pathname, source: "ui" as const };
  effect.mockRejectedValueOnce(new Error("Pusher unavailable"));
  const accepted = await post(input);
  expect(await read()).toEqual(accepted);
  await due(s);
  expect((await s.status()).pending.map(job => job.provider)).toContain("effects");
  expect(await post(input)).toEqual(accepted);
  await due(s);
  expect(effect.mock.calls.map(([snapshot]) => snapshot.operationId)).toEqual([input.operationId, input.operationId]);
  expect((await s.status()).pending).toEqual([]);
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
  expect(d1.size).toBe(0);
  await expireVerification(s);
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
  await expireVerification(s);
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

it("accepts one salary lock, protects it from later changes, and retries its notification", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  expect((await s.read()).snapshot).toBeNull();
  expect(Providers.prototype.write).not.toHaveBeenCalled();
  const effect = vi.spyOn(Providers.prototype, "effect").mockResolvedValue(undefined);
  const draft = { id: crypto.randomUUID(), month: "2026-11", grossUsd: 935, incomeRate: null, receipt: null };
  const salary = (expected: Snapshot | null, entries: unknown[]) => ({
    ...request(expected, { data: { entries } }),
    pathname: "spend/salary-logs.json",
    source: "ui" as const,
  });
  const initial = (await s.commit(salary(null, [draft]))).snapshot;
  await due(s);
  const receipt = { amountMnt: 2_800_000.5, lockedAt: initial.updatedAt };
  const locked = { ...draft, receipt };
  const first = salary(initial, [locked]);
  const competing = salary(initial, [{ ...draft, receipt: { ...receipt, amountMnt: 999 } }]);
  const attempts = await Promise.allSettled([s.commit(first), s.commit(competing)]);
  expect(attempts.filter(attempt => attempt.status === "fulfilled")).toHaveLength(1);
  const winner = attempts[0].status === "fulfilled" ? first : competing;
  const accepted = (await s.read()).snapshot!;
  expect(accepted.payload).toEqual(winner.payload);
  expect((await s.commit(winner)).snapshot).toEqual(accepted);
  for (const entries of [[draft], [], [{ ...(winner.payload as { data: { entries: typeof locked[] } }).data.entries[0], month: "2026-12" }]]) {
    await expect(Promise.resolve(s.commit(salary(accepted, entries)))).rejects.toThrow("Бүртгэгдсэн цалингийн тэмдэглэлийг өөрчлөх боломжгүй.");
  }
  await expect(Promise.resolve(s.commit({ ...salary(accepted, []), deleted: true, payload: null }))).rejects.toThrow("Salary logs cannot be deleted");

  effect.mockRejectedValueOnce(new Error("Temporary Pusher outage"));
  await due(s);
  expect((await s.status()).pending.map(job => job.provider)).toContain("effects");
  await due(s);
  expect((await s.status()).pending).toEqual([]);
  expect(effect.mock.calls.filter(([snapshot]) => snapshot.operationId === winner.operationId)).toHaveLength(2);
});

it("live mode preserves Blob-first fallback when the D1 binding is absent", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "bootstrap", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  await s.commit({ ...request(), operationId: `bootstrap-${crypto.randomUUID()}` });
  expect(blobs.size).toBe(0);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, DOCUMENTS_D1: undefined, STORAGE_MODE: "live", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  vi.mocked(Providers.prototype.read).mockClear();
  await expireVerification(s);
  expect((await s.read()).source).toBe("supabase");
  expect(vi.mocked(Providers.prototype.read).mock.calls.map(([p]) => p)).toEqual(["blob", "supabase"]);
  await due(s);
  expect(blobs.size).toBe(1);
  await expireVerification(s);
  expect((await s.read()).source).toBe("blob");
  expect((await s.status()).pending).toEqual([]);
});

it("HTTP document endpoint returns a new 3600 expense accepted through Supabase when D1 and Blob fail", async () => {
  const pathname = "spend/data.json";
  const s = env.DOCUMENTS.getByName(pathname);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  failD1 = true; failBlob = true;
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
  expect(await response.json()).toEqual({ source: "cache", snapshot });
  expect(snapshot.payload).toEqual(input.payload);
  expect(blobs.size).toBe(0);
  expect(database.size).toBe(1);
  expect(vi.mocked(Providers.prototype.write).mock.calls.map(([p]) => p)).toEqual(["d1", "blob", "supabase"]);
});

it("fails over D1 to Blob and back independently of Pusher delivery", async () => {
  const s = stub();
  const live = () => runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live", BOOTSTRAP_PROVIDER: "supabase" } });
  });
  await live();
  const effect = vi.spyOn(Providers.prototype, "effect").mockResolvedValue(undefined);
  const input = { ...request(), source: "ui" as const };
  failD1 = true;
  const first = (await s.commit(input)).snapshot;
  expect(vi.mocked(Providers.prototype.write).mock.calls.map(([p]) => p)).toEqual(["d1", "blob"]);
  await expireVerification(s);
  expect(await s.read()).toEqual({ snapshot: first, source: "blob" });
  await due(s);
  expect((await s.status()).pending).toEqual([expect.objectContaining({ provider: "d1", attempts: 1 })]);
  expect(effect).toHaveBeenCalledExactlyOnceWith(first, null, "ui");
  await evictDurableObject(s);
  await live();
  failD1 = false;
  await due(s);
  expect(await s.commit(input)).toEqual({ snapshot: first, state: "durablyAccepted" });
  expect(d1.get(key(first))).toEqual(first);
  await expireVerification(s);
  expect(await s.read()).toEqual({ snapshot: first, source: "d1" });
  const latest = (await s.commit({ ...request(first, { value: 2 }), source: "ui" })).snapshot;
  expect(d1.get(key(latest))).toEqual(latest);
  expect(blobs.has(key(latest))).toBe(false);
  expect(effect).toHaveBeenCalledTimes(1);
});

it("cannot mark a superseded head verified or replace the newer D1 retry during backfill", async () => {
  const s = stub();
  const old = (await s.commit(request())).snapshot;
  await runInDurableObject(s, async instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
    failD1 = true;
    const write = { ...request(old, { value: 2 }), source: "ui" as const };
    vi.mocked(Providers.prototype.read).mockImplementationOnce(async () => {
      await instance.commit(write);
      throw new Error("d1_missing");
    });
    expect(await instance.checkD1Replica(true)).toMatchObject({ state: "pending", error: "revision_changed" });
    failD1 = false;
    vi.spyOn(Providers.prototype, "effect").mockResolvedValue(undefined);
  });
  await due(s);
  expect(d1.has(key(old))).toBe(false);
  expect(await s.checkD1Replica(false)).toMatchObject({ state: "verified", revision: 2 });
});

it("quarter-hour reads across clients use no provider reads, including after eviction", async () => {
  const s = stub(); const accepted = (await s.commit(request())).snapshot;
  // Keep the independent replica alarm out of this read accounting check.
  await runInDurableObject(s, (_instance, state) => state.storage.setAlarm(Date.now() + 60_000));
  for (let i = 0; i < 96; i++) {
    const results = await Promise.all([s.read(), s.read(), s.read()]);
    expect(results.map(r => r.snapshot)).toEqual([accepted, accepted, accepted]);
  }
  await evictDurableObject(s);
  expect(await s.read()).toEqual({ source: "cache", snapshot: accepted });
  expect(Providers.prototype.read).not.toHaveBeenCalled();
  expect(Providers.prototype.write).toHaveBeenCalledTimes(1);
});

it("a new accepted revision immediately replaces the verified copy on every client", async () => {
  const s = stub(); const old = (await s.commit(request())).snapshot;
  expect((await s.read()).snapshot).toEqual(old);
  const latest = (await s.commit(request(old, { value: 2 }))).snapshot;
  await evictDurableObject(s);
  expect((await s.read()).snapshot).toEqual(latest);
  expect(Providers.prototype.read).not.toHaveBeenCalled();
});

it("rechecks a day-old verification once and repairs a missing current Blob replica", async () => {
  const s = stub(); const accepted = (await s.commit(request())).snapshot;
  await due(s);
  blobs.clear();
  await runInDurableObject(s, (_instance, state) => {
    state.storage.sql.exec("INSERT OR REPLACE INTO state VALUES (?, ?)", "verifiedRead",
      JSON.stringify({ generation: accepted.generation, revision: accepted.revision,
        verifiedAt: Date.now() - 24 * 60 * 60_000 }));
  });
  const results = await Promise.all([s.read(), s.read(), s.read()]);
  expect(results.every(r => r.snapshot?.revision === accepted.revision)).toBe(true);
  expect(vi.mocked(Providers.prototype.read).mock.calls.map(([p]) => p)).toEqual(["blob", "supabase"]);
  expect((await s.status()).pending.map(j => j.provider)).toEqual(["blob"]);
  await due(s);
  expect(blobs.get(key(accepted))).toEqual(accepted);
  expect((await s.read()).source).toBe("cache");
  expect(Providers.prototype.read).toHaveBeenCalledTimes(2);
});

it("a daily check overlapping a commit cannot serve or cache the older revision", async () => {
  const s = stub(); const old = (await s.commit(request())).snapshot;
  await expireVerification(s);
  await runInDurableObject(s, async instance => {
    let latest = old;
    vi.mocked(Providers.prototype.read).mockImplementationOnce(async () => {
      latest = (await instance.commit(request(old, { value: 2 }))).snapshot;
      return old;
    });
    expect((await instance.read()).snapshot).toEqual(latest);
    expect((await instance.read()).snapshot).toEqual(latest);
  });
});

it("retains notification delivery for non-spend edits and tombstones across retries", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  const effect = vi.spyOn(Providers.prototype, "effect").mockRejectedValueOnce(new Error("Pusher unavailable"))
    .mockResolvedValue(undefined);
  const input = { ...request(null, null), deleted: true, source: "ui" as const };
  const accepted = await s.commit(input);
  await due(s);
  expect((await s.status()).pending.map(j => j.provider)).toEqual(["effects"]);
  await evictDurableObject(s);
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  expect(await s.commit(input)).toEqual(accepted);
  await due(s);
  expect(effect).toHaveBeenCalledTimes(2);
  expect((await s.status()).pending).toEqual([]);
});

it.each([57600, null])("fasting accepts one concurrent start (%s seconds), keeps its receipt, and retries only its invalidation effect", async (plannedDurationSeconds) => {
  const { emptyFasting, applyFastingAction } = await import("../../web/src/modules/fasting/lib/types");
  const s = stub();
  await runInDurableObject(s, instance => { Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } }); });
  const effect = vi.spyOn(Providers.prototype,"effect").mockRejectedValueOnce(new Error("Pusher unavailable")).mockResolvedValue(undefined);
  const at = "2026-10-20T08:00:00.000Z";
  const make = (id: string): Commit => {
    const data = applyFastingAction(emptyFasting(),{action:"start",id,startedAt:at,plannedDurationSeconds,startTimeZone:"Asia/Ulaanbaatar"},at);
    return {pathname:"fasting/data.json",operationId:crypto.randomUUID(),expected:null,payload:{updatedAt:data.updatedAt,data},updatedAt:at,deleted:false,source:"ui"};
  };
  const a=make("session-one"), b=make("session-two");
  const results=await Promise.allSettled([s.commit(a),s.commit(b)]);
  expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  const accepted=await s.read();
  const winning=results[0].status==="fulfilled"?a:b;
  expect((await s.commit(winning)).snapshot).toEqual(accepted.snapshot);
  const receiptResponse=await s.fetch(new Request(`https://coordinator.internal/receipt?operationId=${winning.operationId}`));
  expect((await receiptResponse.json() as {receipt:{snapshot:Snapshot}}).receipt.snapshot.operationId).toBe(winning.operationId);
  await due(s);
  expect((await s.status()).pending.some(j=>j.provider==="effects")).toBe(true);
  await due(s);
  expect((await s.status()).pending).toEqual([]);
  expect(effect).toHaveBeenCalledTimes(2);
  expect(effect.mock.calls[0][0].pathname).toBe("fasting/data.json");
});

it("fasting HTTP commits preserve Marathon sessions when changing plans and ending", async () => {
  const { emptyFasting, applyFastingAction } = await import("../../web/src/modules/fasting/lib/types");
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  let data = emptyFasting();
  let head: Snapshot | null = null;
  const at = "2026-10-20T08:00:00.000Z";
  const changes = [
    { action: "start", id: "session-marathon", startedAt: at, plannedDurationSeconds: null, startTimeZone: "UTC" },
    { action: "update", id: "session-marathon", plannedDurationSeconds: 57600 },
    { action: "update", id: "session-marathon", plannedDurationSeconds: null },
    { action: "end", id: "session-marathon", endedAt: "2026-10-20T09:00:00.000Z" },
  ] as const;
  for (const [index, change] of changes.entries()) {
    data = applyFastingAction(data, change, "2026-10-20T10:00:00.000Z");
    const input: Commit = {
      ...request(head, { data, updatedAt: data.updatedAt }),
      pathname: "fasting/data.json", source: "ui", updatedAt: data.updatedAt,
    };
    const response = await s.fetch(new Request("https://coordinator.internal/commit", {
      method: "POST", body: JSON.stringify(input),
    }));
    expect(response.status).toBe(200);
    const accepted = await response.json() as { snapshot: Snapshot };
    head = accepted.snapshot;
    expect(head.revision).toBe(index + 1);
    expect(head.payload).toEqual({ data, updatedAt: data.updatedAt });
    expect((await s.read()).snapshot).toEqual(head);
    expect(await s.commit(input)).toEqual(accepted);
  }
  expect(data.sessions[0].plannedDurationSeconds).toBeNull();
  expect(data.sessions[0].endedAt).toBe("2026-10-20T09:00:00.000Z");
});

it("fasting validates the entire document and refuses to remove historical tombstones", async () => {
  const { emptyFasting, applyFastingAction } = await import("../../web/src/modules/fasting/lib/types");
  const s=stub();await runInDurableObject(s,instance=>{Object.assign(instance,{env:{...env,STORAGE_MODE:"live"}});});
  const at="2026-10-20T08:00:00.000Z";
  let data=applyFastingAction(emptyFasting(),{action:"start",id:"session-one",startedAt:at,plannedDurationSeconds:3600,startTimeZone:"UTC"},at);
  data=applyFastingAction(data,{action:"delete",id:"session-one"},at);
  const first=(await s.commit({...request(null,{data,updatedAt:data.updatedAt}),pathname:"fasting/data.json",source:"ui"})).snapshot;
  const expected={generation:first.generation,revision:first.revision};
  await expect(Promise.resolve(s.commit({...request(first,{data:emptyFasting()}),expected,pathname:"fasting/data.json",source:"ui"}))).rejects.toThrow("Устгасан бүртгэлийн тэмдэглэгээг хадгална уу.");
  const bad=structuredClone(data);bad.sessions[0].plannedDurationSeconds=0;
  await expect(Promise.resolve(s.commit({...request(first,{data:bad}),expected,pathname:"fasting/data.json",source:"ui"}))).rejects.toThrow("эерэг хугацаа эсвэл Марафон сонгоно уу.");
  await expect(Promise.resolve(s.commit({...request(first,null),expected,deleted:true,pathname:"fasting/data.json",source:"ui"}))).rejects.toThrow("individual sessions");
  expect((await s.read()).snapshot?.revision).toBe(1);
});

it("retains desktop command invalidations across delivery failure and eviction", async () => {
  const s = stub();
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  const effect = vi.spyOn(Providers.prototype, "effect").mockRejectedValueOnce(new Error("Pusher unavailable"))
    .mockResolvedValue(undefined);
  const input = { ...request(null, { data: { devices: [] } }), pathname:"desktop/data.json", source:"system" as const };
  const accepted = await s.commit(input);
  await due(s);
  expect((await s.status()).pending.some(j => j.provider === "effects")).toBe(true);
  await evictDurableObject(s);
  // Runtime configuration is injected for this isolated DO, so restore it after eviction.
  await runInDurableObject(s, instance => {
    Object.assign(instance, { env: { ...env, STORAGE_MODE: "live" } });
  });
  expect(await s.commit(input)).toEqual(accepted);
  await due(s);
  expect((await s.status()).pending).toEqual([]);
  expect(effect).toHaveBeenCalledTimes(2);
  expect(effect.mock.calls[1][0].operationId).toBe(input.operationId);
});
