import { get, list, put } from "@vercel/blob";
import { afterEach, expect, it, vi } from "vitest";
import { Providers, providerFailure } from "../src/providers";
import { hash, replicaKey, type Snapshot } from "../src/protocol";
vi.mock("@vercel/blob", () => ({ list: vi.fn(), get: vi.fn(), put: vi.fn() }));
const config = { STORAGE_NAMESPACE: "production", REPLICA_NAMESPACE: "production",
  REPLICA_URL: "https://replica.test/api/storage", REPLICA_SECRET: "secret" };
afterEach(() => vi.restoreAllMocks());
it("uploads immutable keys unchanged and escapes literal percent signs for Blob read-back", async () => {
  const snapshot: Snapshot = { pathname: "spend/data.json", payload: { data: "current" }, deleted: false,
    revision: 1, generation: "test-generation-0001", operationId: "test-operation-0001",
    updatedAt: new Date(0).toISOString(), hash: await hash({ payload: { data: "current" }, deleted: false }) };
  const key = replicaKey(config.STORAGE_NAMESPACE, snapshot);
  vi.mocked(put).mockResolvedValueOnce({} as Awaited<ReturnType<typeof put>>);
  vi.mocked(get).mockImplementationOnce(async pathname => {
    // Model the URL decoding performed by Blob's HTTP endpoint.
    if (decodeURIComponent(String(pathname)) !== key) return null;
    return { statusCode: 200, stream: new Response(JSON.stringify(snapshot)).body! } as Awaited<ReturnType<typeof get>>;
  });
  await new Providers({ ...config, BLOB_READ_WRITE_TOKEN: "token" }).write("blob", snapshot);
  expect(vi.mocked(put).mock.calls[0][0]).toBe(key);
  expect(vi.mocked(get).mock.calls[0][0]).toContain("spend%252Fdata.json");
});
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

it("reports Blob down independently from a healthy Supabase", async () => {
  vi.mocked(list).mockRejectedValueOnce(new Error("unavailable"));
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  expect(await new Providers({ ...config, BLOB_READ_WRITE_TOKEN: "token" }).status()).toEqual({
    d1: { configured: false, connected: false },
    blob: { configured: true, connected: false, error: "provider_unavailable" },
    supabase: { configured: true, connected: true },
  });
});
it("reports Supabase down independently from a healthy Blob", async () => {
  vi.mocked(list).mockResolvedValueOnce({ blobs: [], hasMore: false, cursor: undefined });
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unavailable"));
  expect(await new Providers({ ...config, BLOB_READ_WRITE_TOKEN: "token" }).status()).toEqual({
    d1: { configured: false, connected: false },
    blob: { configured: true, connected: true },
    supabase: { configured: true, connected: false, error: "provider_unavailable" },
  });
});
it("distinguishes missing provider configuration from an outage", async () => {
  expect(await new Providers({ STORAGE_NAMESPACE: "production" }).status()).toEqual({
    d1: { configured: false, connected: false },
    blob: { configured: false, connected: false },
    supabase: { configured: false, connected: false },
  });
});

it("returns safe Blob authentication errors without exposing SDK messages", async () => {
  vi.mocked(list).mockRejectedValueOnce(new Error("Access denied, please provide a valid token for this resource."));
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
  const status = await new Providers({ ...config, BLOB_READ_WRITE_TOKEN: "token" }).status();
  expect(status.blob).toEqual({ configured: true, connected: false, error: "blob_access_denied" });
});
it("classifies Blob quota, rate limiting, and request timeouts", () => {
  expect(providerFailure(new Error("This store has been suspended."))).toBe("blob_store_suspended");
  expect(providerFailure(new Error("Too many requests please lower the number of concurrent requests 10."))).toBe("blob_rate_limited");
  expect(providerFailure(new Error("The request was aborted."))).toBe("timeout");
});
