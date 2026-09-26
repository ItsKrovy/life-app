import { eq } from "drizzle-orm";
import { ensureSchema, getDb } from "./db/client";
import { documentReplicas } from "./db/schema";
import { DOCUMENT_PATHS, replicaKey, hash, validReplica, type Snapshot } from "./storage-protocol";
import { secretsMatch } from "./secrets";

export async function handleReplicaRequest(request: Request): Promise<Response> {
  const secret = process.env.REPLICA_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "not_configured" }, { status: 503 });
  if (!secretsMatch(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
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
    if (input.namespace !== (process.env.REPLICA_NAMESPACE ?? "staging") || !s || !DOCUMENT_PATHS.has(s.pathname) ||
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
    await ensureSchema();
    const db = getDb();
    if (request.method === "PUT") {
      await db.insert(documentReplicas).values({ key, snapshot: s }).onConflictDoNothing();
    }
    const [row] = await db.select().from(documentReplicas).where(eq(documentReplicas.key, key)).limit(1);
    if (!row) return Response.json({ error: "missing" }, { status: 404 });
    if (!await validReplica(row.snapshot, s)) return Response.json({ error: "replica_conflict" }, { status: 409 });
    return Response.json(row.snapshot, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "replica_unavailable" }, { status: 503 });
  }
}
