import { emptyFasting, validateFasting, validateFastingTransition } from "../../web/src/modules/fasting/lib/types";
import { SPEND_BLOB_PATH } from "../../web/src/modules/spend/lib/paths";
import { stampTrackingState } from "../../web/src/modules/spend/lib/tracking-state";
import {
  SALARY_LOGS_PATH, emptySalaryLogs, validateSalaryLogs, validateSalaryTransition,
} from "../../web/src/modules/spend/lib/salary-logs";
import { DurableObject } from "cloudflare:workers";
import { timingSafeEqual } from "node:crypto";
import { Providers, providerFailure } from "./providers";
import {
  DOCUMENT_PATHS, ProtocolError, hash, matches, retryDelay, validateCommit, unionLogPayload,
  type Commit, type Snapshot, type Receipt, type Provider, type D1ReplicaStatus,
} from "./protocol";

type Job = { id: string; provider: Provider | "effects"; snapshot: string; previous: string;
  source: string; attempts: number; since: number; next_at: number };
type VerifiedRead = { generation: string; revision: number; verifiedAt: number };
type ReplicaRead = { snapshot: Snapshot; source: Provider | "recovery" };
type DocumentRead = { snapshot: Snapshot | null; source: ReplicaRead["source"] | "cache" | "uninitialized" };
const REPLICA_CHECK_MS = 24 * 60 * 60_000;
const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "cache-control": "no-store" },
});

class ProviderCommitError extends ProtocolError {
  constructor(public providers: Record<string, string>) { super(503, "no_provider_accepted"); }
}

export class DocumentCoordinator extends DurableObject<Env> {
  private providers: Providers;
  private replicaRead: Promise<ReplicaRead> | null = null;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.providers = new Providers(env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, provider TEXT NOT NULL,
          snapshot TEXT NOT NULL, previous TEXT NOT NULL, source TEXT NOT NULL,
          attempts INTEGER NOT NULL, since INTEGER NOT NULL, next_at INTEGER NOT NULL);`);
      if (!this.state<string>("generation")) this.setState("generation", crypto.randomUUID());
    });
  }

  private state<T>(key: string): T | null {
    const row = this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM state WHERE key = ?", key).toArray()[0];
    return row ? JSON.parse(row.value) as T : null;
  }
  private setState(key: string, value: unknown) {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO state VALUES (?, ?)", key, JSON.stringify(value));
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/commit" && request.method === "POST") {
        return Response.json(await this.commit(validateCommit(await body(request))));
      }
      if (url.pathname === "/receipt") return Response.json({ receipt: this.receipt(url.searchParams.get("operationId") ?? "") });
      if (url.pathname === "/read") return Response.json(await this.read());
      if (url.pathname === "/status") return Response.json(this.status());
      if (url.pathname === "/replicas/d1" && ["GET", "POST"].includes(request.method)) {
        return json(await this.checkD1Replica(request.method === "POST"));
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    } catch (error) {
      const code = error instanceof Error ? error.message : "unavailable";
      return Response.json({ error: error instanceof ProtocolError ? code : "unavailable",
        ...(error instanceof ProviderCommitError ? { providers: error.providers } : {}) },
        { status: error instanceof ProtocolError ? error.status : 503 });
    }
  }
  private receipt(id: string): Receipt | null {
    const row = this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM receipts WHERE id = ?", id).toArray()[0];
    return row ? JSON.parse(row.value) : null;
  }
  private enqueue(provider: Job["provider"], snapshot: Snapshot, previous: Snapshot | null, source: string) {
    // Keep each effect. Provider replicas may coalesce to the newest head because
    // receipts retain every accepted payload and immutable older copies never win reads.
    const id = provider === "effects" ? `effects:${snapshot.operationId}` : provider;
    this.ctx.storage.sql.exec(`INSERT INTO jobs VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, previous=excluded.previous,
      source=excluded.source, next_at=excluded.next_at`, id, provider, JSON.stringify(snapshot),
      JSON.stringify(previous), source, Date.now(), Date.now() + 1_000);
  }

  private replicaOrder(): Provider[] {
    return this.env.STORAGE_MODE === "live" && this.env.DOCUMENTS_D1
      ? ["d1", "blob", "supabase"] : ["blob", "supabase"];
  }

  async commit(input: Commit) {
    const c = validateCommit(input);
    if (this.env.STORAGE_MODE !== "live" && c.source !== "bootstrap") throw new ProtocolError(503, "bootstrap_only");
    if (this.env.STORAGE_MODE === "live" && c.source === "bootstrap") throw new ProtocolError(409, "bootstrap_disabled");
    const requestHash = await hash(c);
    const check = () => {
      const receipt = this.receipt(c.operationId);
      if (receipt) {
        if (receipt.requestHash !== requestHash) throw new ProtocolError(409, "operation_reused");
        return receipt.snapshot;
      }
      const head = this.state<Snapshot>("head");
      if (head && head.pathname !== c.pathname) throw new ProtocolError(400, "path_mismatch");
      if (!matches(head, c.expected)) throw new ProtocolError(409, "revision_conflict");
      return null;
    };
    const existing = check();
    if (existing) return { snapshot: existing, state: "durablyAccepted" as const };
    if (c.pathname === "fasting/data.json" && c.source !== "bootstrap") {
      const head = this.state<Snapshot>("head");
      try {
        if (c.deleted) { if (head && !head.deleted) throw new Error("Delete individual sessions instead."); }
        else {
          const next = validateFasting((c.payload as { data?: unknown })?.data);
          validateFastingTransition(head?.deleted || !head ? emptyFasting() : validateFasting((head.payload as { data?: unknown }).data), next);
        }
      } catch (error) { throw new ProtocolError(400, error instanceof Error ? error.message : "invalid_fasting"); }
    }
    if (c.pathname === SALARY_LOGS_PATH && c.source !== "bootstrap") {
      const head = this.state<Snapshot>("head");
      try {
        if (c.deleted) throw new Error("Salary logs cannot be deleted.");
        const previous = !head || head.deleted
          ? emptySalaryLogs()
          : validateSalaryLogs((head.payload as { data?: unknown }).data);
        validateSalaryTransition(previous, validateSalaryLogs((c.payload as { data?: unknown })?.data));
      } catch (error) {
        throw new ProtocolError(400, error instanceof Error ? error.message : "invalid_salary_logs");
      }
    }
    let payload = c.pathname === "spend/logs.json" && !c.deleted && c.source !== "bootstrap"
      ? unionLogPayload(this.state<Snapshot>("head")?.payload, c.payload) : c.payload;
    if (c.pathname === SPEND_BLOB_PATH && !c.deleted && c.source !== "bootstrap") {
      payload = stampTrackingState(c.payload, this.state<Snapshot>("head")?.payload, {
        operationId: c.operationId, effectiveAt: new Date().toISOString(),
      });
    }
    if (new TextEncoder().encode(JSON.stringify(payload)).length > 900_000) throw new ProtocolError(413, "document_too_large");
    const snapshot: Snapshot = {
      pathname: c.pathname, generation: this.state<string>("generation")!,
      revision: (c.expected?.revision ?? 0) + 1, operationId: c.operationId,
      payload: JSON.parse(JSON.stringify(payload)), deleted: c.deleted, updatedAt: c.updatedAt,
      hash: await hash({ payload, deleted: c.deleted }),
    };
    const order = this.replicaOrder();
    const bootstrapSupabase = c.source === "bootstrap" && this.env.BOOTSTRAP_PROVIDER === "supabase";
    const failures: Record<string, string> = bootstrapSupabase ? { blob: "skipped_bootstrap" } : {};
    let staged: Provider | undefined;
    for (const provider of bootstrapSupabase ? ["supabase" as const] : order) {
      try {
        await this.providers.write(provider, snapshot);
        staged = provider;
        break;
      } catch (error) {
        failures[provider] = providerFailure(error);
      }
    }
    if (!staged) {
      console.warn(JSON.stringify({ event: "no_provider_accepted", pathname: c.pathname,
        operationId: c.operationId, providers: failures }));
      throw new ProviderCommitError(failures);
    }
    // External I/O above can interleave with other callers. Compare again inside
    // the durable transaction; the losing staged object is never a current head.
    const accepted = await this.ctx.storage.transaction(async () => {
      const duplicate = check();
      if (duplicate) return duplicate;
      const previous = this.state<Snapshot>("head");
      this.setState("head", snapshot);
      // providers.write() already read back and verified this exact snapshot.
      // Persist the verification with the head so eviction does not spend quota.
      this.setState("verifiedRead", { generation: snapshot.generation,
        revision: snapshot.revision, verifiedAt: Date.now() } satisfies VerifiedRead);
      this.ctx.storage.sql.exec("INSERT INTO receipts VALUES (?, ?)", c.operationId,
        JSON.stringify({ requestHash, snapshot } satisfies Receipt));
      for (const provider of order) {
        if (provider === staged) this.ctx.storage.sql.exec("DELETE FROM jobs WHERE id = ?", provider);
        else this.enqueue(provider, snapshot, null, c.source!);
      }
      if (c.source !== "bootstrap") {
        this.enqueue("effects", snapshot, previous, c.source!);
      }
      await this.ctx.storage.setAlarm(Date.now() + 1_000);
      return snapshot;
    });
    return { snapshot: accepted, state: "durablyAccepted" as const };
  }

  async read(): Promise<DocumentRead> {
    const head = this.state<Snapshot>("head");
    if (!head) return { snapshot: null, source: "uninitialized" };
    const verified = this.state<VerifiedRead>("verifiedRead");
    const age = verified ? Date.now() - verified.verifiedAt : Infinity;
    if (verified && matches(head, verified) && age >= 0 && age < REPLICA_CHECK_MS) {
      // Always read the current durable head, not a TTL-cached old document.
      // A save advances it atomically, so other clients see new revisions immediately.
      return { snapshot: head, source: "cache" };
    }
    // A daily integrity check is shared by concurrent phone/web/desktop reads.
    const pending = this.replicaRead ??= this.readReplica(head).finally(() => { this.replicaRead = null; });
    const result = await pending;
    // Provider I/O may overlap a commit. Never return the superseded revision.
    if (!matches(this.state<Snapshot>("head"), result.snapshot)) return this.read();
    return result;
  }

  private async readReplica(head: Snapshot): Promise<ReplicaRead> {
    for (const provider of this.replicaOrder()) {
      if (provider === "blob" && this.env.STORAGE_MODE !== "live" &&
        this.env.BOOTSTRAP_PROVIDER === "supabase" && head.operationId.startsWith("bootstrap-")) continue;
      try {
        const snapshot = await this.providers.read(provider, head);
        if (matches(this.state<Snapshot>("head"), head)) {
          this.setState("verifiedRead", { generation: head.generation,
            revision: head.revision, verifiedAt: Date.now() } satisfies VerifiedRead);
        }
        return { snapshot, source: provider };
      }
      catch {
        // Missing/corrupt copies discovered after initial replication also need repair.
        await this.enqueueReplicaRepair(provider, head);
      }
    }
    // Head includes the recoverable payload, not only a pointer to a failed provider.
    return { snapshot: head, source: "recovery" };
  }

  private async enqueueReplicaRepair(provider: Provider, head: Snapshot) {
    await this.ctx.storage.transaction(async () => {
      if (!matches(this.state<Snapshot>("head"), head)) return;
      const pending = this.ctx.storage.sql.exec("SELECT id FROM jobs WHERE id = ?", provider).toArray();
      if (pending.length) return;
      this.enqueue(provider, head, null, "system");
      await this.ctx.storage.setAlarm(Date.now() + 1_000);
    });
  }

  async checkD1Replica(backfill: boolean): Promise<D1ReplicaStatus> {
    const head = this.state<Snapshot>("head");
    if (!head) return { state: "uninitialized" };
    const { generation, revision } = head;
    let error: string | undefined;
    try {
      await this.providers.read("d1", head);
    } catch (cause) {
      error = providerFailure(cause);
      if (backfill && this.env.DOCUMENTS_D1) await this.enqueueReplicaRepair("d1", head);
    }
    if (!matches(this.state<Snapshot>("head"), head)) error = "revision_changed";
    return error ? { state: "pending", error, generation, revision }
      : { state: "verified", generation, revision, hash: head.hash, deleted: head.deleted };
  }

  status() {
    const head = this.state<Snapshot>("head");
    const jobs = this.ctx.storage.sql.exec<{ provider: string; attempts: number; since: number; next_at: number }>(
      "SELECT provider, attempts, since, next_at FROM jobs ORDER BY since").toArray();
    return { version: head ? { generation: head.generation, revision: head.revision } : null,
      hash: head?.hash ?? null, deleted: head?.deleted ?? null,
      pending: jobs, state: jobs.some(j => j.provider !== "effects") ? "durablyAccepted" : head ? "replicated" : "uninitialized",
      oldestPendingMs: jobs.length ? Date.now() - jobs[0].since : 0 };
  }

  async alarm() {
    // Re-arm before external I/O. A crash or exhausted platform retry budget
    // leaves durable work discoverable and another scheduled attempt.
    await this.ctx.storage.setAlarm(Date.now() + 60_000);
    const jobs = this.ctx.storage.sql.exec<Job>("SELECT * FROM jobs WHERE next_at <= ? ORDER BY since LIMIT 10", Date.now()).toArray();
    for (const job of jobs) {
      const snapshot: Snapshot = JSON.parse(job.snapshot);
      if (job.provider === "blob" && this.env.STORAGE_MODE !== "live" &&
        job.source === "bootstrap" && this.env.BOOTSTRAP_PROVIDER === "supabase") {
        // Keep the repair obligation durable without spending Blob quota during
        // the restricted bootstrap window. Live mode always repairs Blob.
        this.ctx.storage.sql.exec("UPDATE jobs SET next_at = ? WHERE id = ? AND snapshot = ?",
          Date.now() + 3_600_000, job.id, job.snapshot);
        continue;
      }
      try {
        if (job.provider === "effects") await this.providers.effect(snapshot, JSON.parse(job.previous), job.source);
        else await this.providers.write(job.provider, snapshot, { repairAccepted: true });
        // An old completion cannot erase work queued by a newer commit.
        this.ctx.storage.sql.exec("DELETE FROM jobs WHERE id = ? AND snapshot = ?", job.id, job.snapshot);
      } catch (error) {
        const attempts = job.attempts + 1;
        this.ctx.storage.sql.exec("UPDATE jobs SET attempts = ?, next_at = ? WHERE id = ? AND snapshot = ?",
          attempts, Date.now() + retryDelay(attempts), job.id, job.snapshot);
        console.warn(JSON.stringify({ event: "replication_pending", pathname: snapshot.pathname,
          provider: job.provider, error: providerFailure(error), revision: snapshot.revision, operationId: snapshot.operationId,
          attempts, lagMs: Date.now() - job.since, alert: Date.now() - job.since > 300_000 }));
      }
    }
    await this.ctx.storage.transaction(async () => {
      const row = this.ctx.storage.sql.exec<{ next_at: number | null }>("SELECT MIN(next_at) AS next_at FROM jobs").one();
      if (row.next_at === null) await this.ctx.storage.deleteAlarm();
      else await this.ctx.storage.setAlarm(Math.max(Date.now() + 100, row.next_at));
    });
  }
}

async function body(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new ProtocolError(400, "missing_body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 900_000) { await reader.cancel(); throw new ProtocolError(413, "document_too_large"); }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ProtocolError(400, "invalid_json"); }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const expected = env.COORDINATOR_SECRET;
    if (!expected || expected.length < 32) return json({ error: "not_configured" }, 503);
    const supplied = request.headers.get("authorization") ?? "";
    const a = Buffer.from(supplied); const b = Buffer.from(`Bearer ${expected}`);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: "unauthorized" }, 401);
    try {
      const url = new URL(request.url);
      if (url.pathname === "/health" && request.method === "GET") {
        const info = { namespace: env.STORAGE_NAMESPACE, mode: env.STORAGE_MODE ?? "bootstrap",
          bootstrapProvider: env.BOOTSTRAP_PROVIDER ?? "blob", blobConfigured: Boolean(env.BLOB_READ_WRITE_TOKEN) };
        if (url.searchParams.get("check") === "status") {
          return json({ ok: true, ...info, providers: await new Providers(env).status() });
        }
        if (url.searchParams.get("check") === "providers") {
          try { return json({ ok: true, ...info, replica: await new Providers(env).health() }); }
          catch (error) { return json({ ok: false, ...info, error: providerFailure(error) }, 503); }
        }
        if (url.searchParams.get("check") === "transport") {
          try { await new Providers(env).transportProbe(); return json({ ok: true, ...info, transport: "put" }); }
          catch (error) { return json({ ok: false, ...info, error: providerFailure(error) }, 503); }
        }
        return json({ ok: true, ...info });
      }
      if (url.pathname === "/commit" && request.method === "POST") {
        const input = validateCommit(await body(request));
        const stub = env.DOCUMENTS.getByName(input.pathname);
        const response = await stub.fetch("https://coordinator.internal/commit", { method: "POST", body: JSON.stringify(input) });
        return new Response(response.body, { status: response.status, headers: response.headers });
      }
      const pathname = url.searchParams.get("pathname") ?? "";
      if (!DOCUMENT_PATHS.has(pathname)) return json({ error: "invalid_path" }, 400);
      const stub = env.DOCUMENTS.getByName(pathname);
      if (url.pathname === "/receipt" && request.method === "GET") {
        const operationId = url.searchParams.get("operationId") ?? "";
        if (!/^[a-zA-Z0-9_-]{16,100}$/.test(operationId)) return json({ error: "invalid_operation" }, 400);
        const response = await stub.fetch(`https://coordinator.internal/receipt?operationId=${encodeURIComponent(operationId)}`);
        return new Response(response.body, { status: response.status, headers: { "cache-control": "no-store" } });
      }
      if (url.pathname === "/document" && request.method === "GET") {
        const response = await stub.fetch("https://coordinator.internal/read");
        return new Response(response.body, { status: response.status, headers: response.headers });
      }
      if (url.pathname === "/status" && request.method === "GET") {
        const response = await stub.fetch("https://coordinator.internal/status");
        return new Response(response.body, { status: response.status, headers: response.headers });
      }
      if (url.pathname === "/replicas/d1" && ["GET", "POST"].includes(request.method)) {
        return stub.fetch("https://coordinator.internal/replicas/d1", { method: request.method });
      }
      return json({ error: "not_found" }, 404);
    } catch (error) {
      // RPC preserves Error.message but may not preserve custom properties.
      const code = error instanceof Error ? error.message : "unavailable";
      const status = error instanceof ProtocolError ? error.status :
        ["revision_conflict", "operation_reused"].includes(code) ? 409 : 503;
      return json({ error: ["revision_conflict", "operation_reused", "no_provider_accepted", "invalid_request", "invalid_json", "document_too_large"].includes(code) ? code : "unavailable" }, status);
    }
  },
} satisfies ExportedHandler<Env>;
