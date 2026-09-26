import { afterEach, expect, it, vi } from "vitest";
import { Providers, providerFailure } from "../src/providers";
import { hash, type Snapshot } from "../src/protocol";
const config = { STORAGE_NAMESPACE: "production", REPLICA_NAMESPACE: "production",
  REPLICA_URL: "https://replica.test/api/storage", REPLICA_SECRET: "secret" };
afterEach(() => vi.restoreAllMocks());
it("readiness checks namespace through authenticated GET without writing a snapshot", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  await new Providers(config).health();
  expect(String(fetch.mock.calls[0][0])).toBe("https://replica.test/api/storage?namespace=production");
  expect(fetch.mock.calls[0][1]?.body).toBeUndefined();
  expect(fetch.mock.calls[0][1]?.headers).toEqual({ authorization: "Bearer secret" });
});
it("reports endpoint auth/namespace errors without leaking response bodies", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "namespace_mismatch", secret: "never show" }, { status: 400 }));
  await expect(new Providers(config).health()).rejects.toThrow("replica_http_400:namespace_mismatch");
  expect(providerFailure(new Error("credentials=secret"))).toBe("provider_unavailable");
});
it("probes PUT transport with a payload that cannot reach database writes", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "invalid_replica" }, { status: 400 }));
  await new Providers(config).transportProbe();
  expect(fetch.mock.calls[0][1]?.method).toBe("PUT");
  expect(String(fetch.mock.calls[0][1]?.body)).toContain("diagnostic/invalid");
});
it("a replica write is not accepted unless a subsequent read verifies the payload", async () => {
  const snapshot: Snapshot = { pathname: "state/planner.json", payload: null, deleted: true,
    revision: 1, generation: "test-generation-0001", operationId: "test-operation-0001", updatedAt: new Date(0).toISOString(),
    hash: await hash({ payload: null, deleted: true }) };
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json({ ...snapshot, payload: "corrupt" }));
  await expect(new Providers(config).write("supabase", snapshot)).rejects.toThrow("replica_mismatch");
});
