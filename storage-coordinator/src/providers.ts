import { replicaKey, validReplica, type Snapshot, type Provider } from "./protocol";

export type ProviderEnv = {
  BLOB_READ_WRITE_TOKEN?: string;
  STORAGE_NAMESPACE: string;
  REPLICA_URL?: string;
  REPLICA_SECRET?: string;
  REPLICA_NAMESPACE?: string;
};

export class Providers {
  constructor(private env: ProviderEnv) {}

  async status() {
    const probe = async (configured: boolean, check: () => Promise<unknown>) => {
      if (!configured) return { configured: false, connected: false };
      try {
        await check();
        return { configured: true, connected: true };
      } catch (error) {
        return { configured: true, connected: false, error: providerFailure(error) };
      }
    };
    const [blob, supabase] = await Promise.all([
      probe(Boolean(this.env.BLOB_READ_WRITE_TOKEN), async () => {
        const { list } = await import("@vercel/blob");
        await list({ token: this.env.BLOB_READ_WRITE_TOKEN, limit: 1,
          prefix: `${this.env.STORAGE_NAMESPACE}/`, abortSignal: AbortSignal.timeout(8_000) });
      }),
      probe(Boolean(this.env.REPLICA_URL && this.env.REPLICA_SECRET), () => this.health()),
    ]);
    return { blob, supabase };
  }

  async health(): Promise<unknown> {
    if (!this.env.REPLICA_URL || !this.env.REPLICA_SECRET) throw new Error("replica_not_configured");
    const url = new URL(this.env.REPLICA_URL);
    if (url.protocol !== "https:") throw new Error("https_required");
    url.searchParams.set("namespace", this.env.REPLICA_NAMESPACE ?? this.env.STORAGE_NAMESPACE);
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${this.env.REPLICA_SECRET}` } });
    await checkResponse(response);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("replica_invalid_response");
    }
    const result = await response.json() as { ok?: boolean };
    if (result.ok !== true) throw new Error("replica_invalid_response");
    return result;
  }

  async transportProbe(): Promise<void> {
    if (!this.env.REPLICA_URL || !this.env.REPLICA_SECRET) throw new Error("replica_not_configured");
    const url = new URL(this.env.REPLICA_URL);
    const response = await fetch(url, {
      method: "PUT", redirect: "manual", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${this.env.REPLICA_SECRET}`, "content-type": "application/json" },
      // Deliberately invalid and rejected before database access. This verifies
      // Worker-to-Vercel PUT transport without creating a replica.
      body: JSON.stringify({ namespace: this.env.REPLICA_NAMESPACE ?? this.env.STORAGE_NAMESPACE,
        snapshot: { pathname: "diagnostic/invalid", payload: null } }),
    });
    if (response.status !== 400 || !response.headers.get("content-type")?.includes("application/json")) {
      throw new Error(`transport_http_${response.status}`);
    }
    const result = await response.json() as { error?: string };
    if (result.error !== "invalid_replica") throw new Error("transport_invalid_response");
  }

  private async supabase(method: string, snapshot: Snapshot, extra: Record<string, unknown> = {}): Promise<Response> {
    if (!this.env.REPLICA_URL || !this.env.REPLICA_SECRET) throw new Error("replica_not_configured");
    const url = new URL(this.env.REPLICA_URL);
    if (url.protocol !== "https:") throw new Error("https_required");
    return fetch(url, {
      // Observe redirects as errors. Never automatically forward the replica
      // bearer secret to a different origin.
      method, redirect: "manual",
      headers: { authorization: `Bearer ${this.env.REPLICA_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ namespace: this.env.REPLICA_NAMESPACE ?? this.env.STORAGE_NAMESPACE, snapshot, ...extra }),
      // A Vercel cold start plus a fresh Supabase TLS connection can exceed
      // eight seconds. Coordinator clients already allow 45 seconds, while
      // this bound still leaves time for a safe error response and retry.
      signal: AbortSignal.timeout(30_000),
    });
  }

  async effect(snapshot: Snapshot, previous: Snapshot | null, source: string): Promise<void> {
    const response = await this.supabase("POST", snapshot, { action: "effects", previous, source });
    await checkResponse(response);
  }

  async read(provider: Provider, snapshot: Snapshot): Promise<Snapshot> {
    let value: unknown;
    if (provider === "blob") {
      if (!this.env.BLOB_READ_WRITE_TOKEN) throw new Error("blob_not_configured");
      const { get } = await import("@vercel/blob");
      // get() inserts the pathname directly into a URL. Replica keys contain
      // literal %2F in the document segment, so escape each segment for transport
      // without changing the immutable storage key used by put() or Supabase.
      const pathname = replicaKey(this.env.STORAGE_NAMESPACE, snapshot)
        .split("/").map(encodeURIComponent).join("/");
      const response = await get(pathname, {
        access: "private", token: this.env.BLOB_READ_WRITE_TOKEN,
        useCache: false, abortSignal: AbortSignal.timeout(8_000),
      });
      if (!response || response.statusCode !== 200 || !response.stream) throw new Error("blob_missing");
      value = await new Response(response.stream).json();
    } else {
      const response = await this.supabase("POST", snapshot);
      await checkResponse(response);
      value = await response.json();
    }
    if (!await validReplica(value, snapshot)) throw new Error("replica_mismatch");
    return value as Snapshot;
  }

  async write(provider: Provider, snapshot: Snapshot): Promise<void> {
    if (provider === "blob") {
      if (!this.env.BLOB_READ_WRITE_TOKEN) throw new Error("blob_not_configured");
      try {
        const { put } = await import("@vercel/blob");
        await put(replicaKey(this.env.STORAGE_NAMESPACE, snapshot), JSON.stringify(snapshot), {
          access: "private", token: this.env.BLOB_READ_WRITE_TOKEN,
          addRandomSuffix: false, allowOverwrite: false, contentType: "application/json",
          abortSignal: AbortSignal.timeout(8_000),
        });
      } catch (error) {
        // An existing immutable object or a lost response can mean success.
        // Only the exact matching content resolves an uncertain upload.
        try { await this.read("blob", snapshot); return; }
        catch { throw error; }
      }
    } else {
      const response = await this.supabase("PUT", snapshot);
      await checkResponse(response);
    }
    await this.read(provider, snapshot);
  }
}

// Only known codes cross the service boundary: never echo provider bodies,
// credential-bearing URLs, SDK messages, or financial payloads.
export function providerFailure(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  // Match only fixed SDK messages; never return arbitrary provider text.
  const blobErrors: Record<string, string> = {
    "Access denied, please provide a valid token for this resource.": "blob_access_denied",
    "This store does not exist.": "blob_store_not_found",
    "This store has been suspended.": "blob_store_suspended",
    "The blob service is currently not available. Please try again.": "blob_service_unavailable",
    "The request was aborted.": "timeout",
  };
  if (blobErrors[code]) return blobErrors[code];
  if (/^Too many requests please lower the number of concurrent requests/.test(code)) return "blob_rate_limited";
  if (/^(replica_(not_configured|invalid_response|mismatch)|https_required|blob_(not_configured|missing))$/.test(code) ||
      /^replica_http_\d{3}(:(not_configured|unauthorized|namespace_mismatch|invalid_replica|database_timeout|replica_unavailable|replica_conflict|missing))?$/.test(code)) return code;
  if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) return "timeout";
  const cause = error instanceof Error && error.cause && typeof error.cause === "object" && "code" in error.cause
    ? String(error.cause.code) : "";
  if (["ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "ETIMEDOUT"].includes(cause)) {
    return `network_${cause.toLowerCase()}`;
  }
  if (/network connection lost/i.test(code)) return "network_connection_lost";
  if (/redirect/i.test(code)) return "redirect_rejected";
  if (/fetch failed/i.test(code)) return "fetch_failed";
  return "provider_unavailable";
}

async function checkResponse(response: Response): Promise<void> {
  if (response.ok) return;
  // Inspect only small JSON errors from our own endpoint.
  let detail = "";
  if (response.headers.get("content-type")?.includes("application/json")) {
    const reader = response.body?.getReader();
    if (reader) {
      const { value } = await reader.read();
      await reader.cancel();
      if (value && value.length < 1024) {
        try {
          const { error } = JSON.parse(new TextDecoder().decode(value));
          if (["not_configured", "unauthorized", "namespace_mismatch", "invalid_replica", "database_timeout", "replica_unavailable", "replica_conflict", "missing"].includes(error)) detail = `:${error}`;
        } catch { /* Status remains useful for non-JSON proxy responses. */ }
      }
    }
  }
  throw new Error(`replica_http_${response.status}${detail}`);
}
