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

  private async supabase(method: string, snapshot: Snapshot, extra: Record<string, unknown> = {}): Promise<Response> {
    if (!this.env.REPLICA_URL || !this.env.REPLICA_SECRET) throw new Error("replica_not_configured");
    const url = new URL(this.env.REPLICA_URL);
    if (url.protocol !== "https:") throw new Error("https_required");
    return fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(8_000),
      headers: { authorization: `Bearer ${this.env.REPLICA_SECRET}`, "content-type": "application/json" },
      body: JSON.stringify({ namespace: this.env.REPLICA_NAMESPACE ?? this.env.STORAGE_NAMESPACE, snapshot, ...extra }),
    });
  }

  async effect(snapshot: Snapshot, previous: Snapshot | null, source: string): Promise<void> {
    const response = await this.supabase("POST", snapshot, { action: "effects", previous, source });
    if (!response.ok) throw new Error(`effects_http_${response.status}`);
  }

  async read(provider: Provider, snapshot: Snapshot): Promise<Snapshot> {
    let value: unknown;
    if (provider === "blob") {
      if (!this.env.BLOB_READ_WRITE_TOKEN) throw new Error("blob_not_configured");
      const { get } = await import("@vercel/blob");
      const response = await get(replicaKey(this.env.STORAGE_NAMESPACE, snapshot), {
        access: "private", token: this.env.BLOB_READ_WRITE_TOKEN,
        useCache: false, abortSignal: AbortSignal.timeout(8_000),
      });
      if (!response || response.statusCode !== 200 || !response.stream) throw new Error("blob_missing");
      value = await new Response(response.stream).json();
    } else {
      const response = await this.supabase("POST", snapshot);
      if (!response.ok) throw new Error(`replica_http_${response.status}`);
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
      if (!response.ok) throw new Error(`replica_http_${response.status}`);
    }
    await this.read(provider, snapshot);
  }
}
