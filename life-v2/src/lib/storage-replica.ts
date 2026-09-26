import { getSql } from "./db/client";
import { DOCUMENT_PATHS, replicaKey, hash, validReplica, type Snapshot } from "./storage-protocol";
import { secretsMatch } from "./secrets";

export async function handleReplicaRequest(request: Request): Promise<Response> {
  const startedAt = Date.now();
  let stage = "authorize";
  const secret = process.env.REPLICA_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "not_configured" }, { status: 503 });
  if (!secretsMatch(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    stage = "parse";
    if (request.method === "GET") {
      const namespace = new URL(request.url).searchParams.get("namespace");
      if (namespace !== (process.env.REPLICA_NAMESPACE ?? "staging")) {
        return Response.json({ error: "namespace_mismatch" }, { status: 400 });
      }
      // Read-only readiness check: deployment/schema setup must happen first.
      const sql = getSql();
      await sql`select key from document_replicas limit 0`;
      const [control] = await sql`select mode from document_storage_control where id = 1`;
      if (!control) throw new Error("missing_control");
      return Response.json({ ok: true, namespace, mode: control.mode,
        documentStorage: process.env.DOCUMENT_STORAGE ?? "legacy" }, { headers: { "cache-control": "no-store" } });
    }
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: "missing_body" }, { status: 400 });
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) { await reader.cancel(); return Response.json({ error: "too_large" }, { status: 413 }); }
      chunks.push(value);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      namespace: string; snapshot: Snapshot; action?: string; previous?: Snapshot | null; source?: string;
    };
    const s = input.snapshot;
    if (input.namespace !== (process.env.REPLICA_NAMESPACE ?? "staging")) {
      return Response.json({ error: "namespace_mismatch" }, { status: 400 });
    }
    if (!s || !DOCUMENT_PATHS.has(s.pathname) ||
      typeof s.generation !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(s.generation) ||
      !Number.isSafeInteger(s.revision) || s.revision < 1 || !/^[a-zA-Z0-9_-]{16,100}$/.test(s.operationId) ||
      typeof s.deleted !== "boolean" || !Number.isFinite(Date.parse(s.updatedAt)) ||
      s.hash !== await hash({ payload: s.payload, deleted: s.deleted })) {
      return Response.json({ error: "invalid_replica" }, { status: 400 });
    }
    if (input.action === "effects" && request.method === "POST") {
      const { deliverStorageEffects } = await import("./storage-effects");
      await deliverStorageEffects(s, input.previous ?? null, input.source);
      return Response.json({ ok: true });
    }
    const key = replicaKey(input.namespace, s);
    const sql = getSql();
    let stored: unknown;
    if (request.method === "PUT") {
      stage = "write";
      await sql.begin(async tx => {
        await tx`set local statement_timeout = '10s'`;
        await tx`set local lock_timeout = '3s'`;
        await tx`insert into document_replicas (key, snapshot)
          values (${key}, cast(${JSON.stringify(s)} as jsonb))
          on conflict (key) do nothing`;
        const [row] = await tx`select snapshot from document_replicas where key = ${key}`;
        stored = row?.snapshot;
      });
    } else {
      stage = "read";
      const [row] = await sql`select snapshot from document_replicas where key = ${key}`;
      stored = row?.snapshot;
    }
    if (!stored) return Response.json({ error: "missing" }, { status: 404 });
    if (!await validReplica(stored, s)) return Response.json({ error: "replica_conflict" }, { status: 409 });
    console.info(JSON.stringify({ event: "replica_request", stage: "complete", method: request.method,
      pathname: s.pathname, operationId: s.operationId, elapsedMs: Date.now() - startedAt }));
    return Response.json(stored, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
    const timeout = code === "57014" || code === "55P03" || error instanceof DOMException && error.name === "TimeoutError";
    console.error(JSON.stringify({ event: "replica_request_failed", stage, code,
      elapsedMs: Date.now() - startedAt }));
    return Response.json({ error: timeout ? "database_timeout" : "replica_unavailable" }, { status: 503 });
  }
}
