import { env, exports } from "cloudflare:workers";
import { reset, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "../migrations/0001_document_replicas.sql?raw";
import { Providers } from "../src/providers";
import { hash, replicaKey, type Snapshot } from "../src/protocol";

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const config = { STORAGE_NAMESPACE: "test", DOCUMENTS_D1: env.DOCUMENTS_D1 };
const migrate = () => env.DOCUMENTS_D1.prepare(schema).run();

it("uses the migration and verifies exact immutable D1 revisions, including deletes", async () => {
  const providers = new Providers(config);
  expect((await providers.status()).d1).toEqual({ configured: true, connected: false, error: "d1_schema_missing" });
  await migrate();
  expect((await providers.status()).d1).toEqual({ configured: true, connected: true });
  const first: Snapshot = {
    pathname: "gaming/data.json", generation: crypto.randomUUID(), revision: 1, operationId: crypto.randomUUID(),
    payload: { data: "current" }, deleted: false, updatedAt: new Date(0).toISOString(),
    hash: await hash({ payload: { data: "current" }, deleted: false }),
  };
  const deleted: Snapshot = {
    ...first, revision: 2, operationId: crypto.randomUUID(), payload: null, deleted: true,
    hash: await hash({ payload: null, deleted: true }),
  };
  await providers.write("d1", first);
  await providers.write("d1", deleted);
  await providers.write("d1", first);
  expect(await providers.read("d1", deleted)).toEqual(deleted);
  expect(await providers.read("d1", first)).toEqual(first);
  await expect(new Providers({ ...config, STORAGE_NAMESPACE: "other" }).read("d1", first)).rejects.toThrow("d1_missing");
  await expect(providers.write("d1", { ...first, updatedAt: new Date(1).toISOString() })).rejects.toThrow("replica_mismatch");

  const key = replicaKey(config.STORAGE_NAMESPACE, deleted);
  await env.DOCUMENTS_D1.prepare("UPDATE document_replicas SET snapshot = ? WHERE replica_key = ?")
    .bind(JSON.stringify({ ...deleted, payload: first.payload }), key).run();
  await expect(providers.read("d1", deleted)).rejects.toThrow("replica_mismatch");
  await expect(providers.write("d1", deleted)).rejects.toThrow("replica_mismatch");
  await providers.write("d1", deleted, { repairAccepted: true });
  expect(await providers.read("d1", deleted)).toEqual(deleted);
});

it("bounds an unresponsive binding and exposes a safe reason", async () => {
  vi.useFakeTimers();
  try {
    const db = { prepare: () => ({ bind: () => ({ first: () => new Promise(() => {}) }) }) };
    const status = new Providers({ ...config, DOCUMENTS_D1: db as unknown as D1Database }).status();
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await status).d1).toEqual({ configured: true, connected: false, error: "d1_timeout" });
  } finally {
    vi.useRealTimers();
  }
});

it("authenticates backfill and copies only the accepted head without changing receipts or publishing", async () => {
  await migrate();
  const pathname = "gaming/data.json";
  const stub = env.DOCUMENTS.getByName(pathname);
  const write = Providers.prototype.write;
  vi.spyOn(Providers.prototype, "write").mockImplementation(function (this: Providers, provider, snapshot, options) {
    return provider === "d1" ? write.call(this, provider, snapshot, options) : Promise.resolve();
  });
  const effect = vi.spyOn(Providers.prototype, "effect").mockResolvedValue(undefined);
  const operationId = `bootstrap-${crypto.randomUUID()}`;
  const { snapshot } = await stub.commit({ pathname, operationId, expected: null, payload: null, deleted: true,
    updatedAt: new Date(0).toISOString(), source: "bootstrap" });
  const statusUrl = `https://coordinator.test/replicas/d1?pathname=${encodeURIComponent(pathname)}`;
  const headers = { authorization: `Bearer ${env.COORDINATOR_SECRET}` };
  expect((await exports.default.fetch(statusUrl, { method: "POST" })).status).toBe(401);
  const replica = async (method: "GET" | "POST") => {
    const response = await exports.default.fetch(statusUrl, { method, headers });
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await replica("GET")).toMatchObject({ state: "pending", error: "d1_missing" });
  expect((await stub.status()).pending.map(job => job.provider)).toEqual(["supabase"]);
  expect(await replica("POST")).toMatchObject({ state: "pending", revision: 1 });
  expect(await replica("POST")).toMatchObject({ state: "pending", revision: 1 });
  expect((await stub.status()).pending.filter(job => job.provider === "d1")).toHaveLength(1);
  await runInDurableObject(stub, async (_instance, state) => {
    state.storage.sql.exec("UPDATE jobs SET next_at = 0");
    await state.storage.setAlarm(Date.now() + 60_000);
  });
  await runDurableObjectAlarm(stub);
  expect(await replica("GET")).toEqual({
    state: "verified", revision: 1, generation: snapshot.generation, hash: snapshot.hash, deleted: true,
  });
  expect(await new Providers(config).read("d1", snapshot)).toEqual(snapshot);
  expect((await stub.read()).snapshot).toEqual(snapshot);
  expect((await stub.status()).pending).toEqual([]);
  const response = await exports.default.fetch(`https://coordinator.test/receipt?pathname=${encodeURIComponent(pathname)}&operationId=${operationId}`, { headers });
  expect(await response.json()).toMatchObject({ receipt: { snapshot } });
  expect(effect).not.toHaveBeenCalled();
});
