/** Controlled, resumable cutover. Default invocation is read-only. See docs/storage-setup.md. */
import { mkdir, writeFile } from "node:fs/promises";
import { ensureSchema, getSql } from "../src/lib/db/client";
import { coordinatorRequest } from "../src/lib/coordinator-client";
import { DOCUMENT_PATHS, replicaKey, validReplica, type Snapshot } from "../src/lib/storage-protocol";
import { planBootstrap, verifyBaseline, type LegacyHead } from "../src/lib/coordinator-migration";

type Health = { ok: boolean; namespace: string; mode: "bootstrap" | "live"; bootstrapProvider: string;
  replica?: { namespace: string; mode: string; documentStorage: string } };
type Status = { state: string; pending: Array<{ provider: string; attempts: number }>; oldestPendingMs: number };
const actions = ["--check", "--prepare", "--freeze", "--seed", "--verify", "--activate"];
const args = process.argv.slice(2);
const action = args.find(a => actions.includes(a)) ?? "--check";
const allowPendingBlob = args.includes("--allow-pending-blob");

async function main() {
  if (args.some(a => !actions.includes(a) && a !== "--allow-pending-blob") || args.filter(a => actions.includes(a)).length > 1) {
    throw new Error(`Usage: npm run migrate:coordinator -- [${actions.join(" | ")}] [--allow-pending-blob]`);
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (action === "--prepare") {
    await ensureSchema();
    console.log("Schema and legacy-write fence installed. No document heads changed.");
    return;
  }
  if (!process.env.REPLICA_NAMESPACE) throw new Error("REPLICA_NAMESPACE is required; it must match the Worker and deployed web app");
  const sql = getSql();
  const health = await coordinatorRequest<Health>("/health?check=providers");
  if (!health.replica || !health.mode) throw new Error("Deploy the updated Worker and web app before migrating: provider readiness is unavailable");
  if (health.namespace !== process.env.REPLICA_NAMESPACE || health.replica.namespace !== health.namespace) {
    throw new Error("Namespace mismatch between local environment, Worker, and replica endpoint");
  }
  const [control] = await sql`select mode from document_storage_control where id = 1`;
  if (!control) throw new Error("Missing storage control row; run --prepare first");
  if (control.mode !== health.replica.mode) throw new Error("Local DATABASE_URL and deployed replica endpoint disagree about storage mode; verify they use the same database");
  console.log(JSON.stringify({ action, databaseMode: control.mode, workerMode: health.mode,
    namespace: health.namespace, webMode: health.replica.documentStorage, bootstrapProvider: health.bootstrapProvider }));

  if (action === "--check") {
    for (const pathname of DOCUMENT_PATHS) console.log(JSON.stringify({ pathname,
      ...await coordinatorRequest<Status>(`/status?pathname=${encodeURIComponent(pathname)}`) }));
    return;
  }
  if (process.env.DOCUMENT_STORAGE === "coordinator") throw new Error("Run migration commands with local DOCUMENT_STORAGE=legacy");
  if (health.mode !== "bootstrap") throw new Error("Keep Worker STORAGE_MODE=bootstrap until activation is verified");
  if (control.mode === "coordinator") throw new Error("Already activated; use --check. Never reseed live data");
  if (action === "--freeze") {
    // The trigger's FOR SHARE lock makes this wait for in-flight legacy writers.
    // Persist the fence before any remote call: interruptions cannot reopen writes.
    await sql`update document_storage_control set mode = 'frozen' where id = 1 and mode = 'legacy'`;
    await mkdir(".storage-backups", { recursive: true, mode: 0o700 });
    const rows = await sql`select pathname, payload, updated_at from documents order by pathname`;
    const file = `.storage-backups/legacy-${Date.now()}.json`;
    await writeFile(file, JSON.stringify(rows, null, 2), { mode: 0o600, flag: "wx" });
    console.log(`Legacy writes frozen; private local backup: ${file}. Keep this backup. Resume with --seed.`);
    return;
  }
  if (control.mode !== "frozen") throw new Error("Run --freeze before seeding/verifying/activating so concurrent legacy writes cannot escape the baseline");
  const rows = await sql`select pathname, payload, updated_at from documents order by pathname`;
  const unknown = rows.filter(row => !DOCUMENT_PATHS.has(row.pathname));
  if (unknown.length) throw new Error(`Unregistered legacy documents: ${unknown.map(r => r.pathname).join(", ")}; register them before cutover`);
  const heads: LegacyHead[] = rows.map(row => ({ pathname: row.pathname, payload: row.payload, updatedAt: new Date(row.updated_at).toISOString() }));
  let pendingBlob = false;
  for (const pathname of DOCUMENT_PATHS) {
    const path = `/document?pathname=${encodeURIComponent(pathname)}`;
    let { snapshot } = await coordinatorRequest<{ snapshot: Snapshot | null }>(path);
    const row = heads.find(h => h.pathname === pathname);
    if (action === "--seed") {
      const commit = await planBootstrap(pathname, row, snapshot);
      if (commit) await coordinatorRequest("/commit", commit);
      ({ snapshot } = await coordinatorRequest<{ snapshot: Snapshot | null }>(path));
    }
    const verified = await verifyBaseline(pathname, row, snapshot);
    // Verify the replica in THIS database, not merely the coordinator's recovery payload.
    const key = replicaKey(health.namespace, verified);
    const [replica] = await sql`select snapshot from document_replicas where key = ${key}`;
    const status = await coordinatorRequest<Status>(`/status?pathname=${encodeURIComponent(pathname)}`);
    if (!replica || !await validReplica(replica.snapshot, verified)) {
      throw new Error(`${pathname}: Supabase replica missing/different; wait for replication and rerun ${action}`);
    }
    const otherPending = status.pending.filter(j => j.provider !== "blob");
    if (otherPending.length) throw new Error(`${pathname}: non-Blob replication/effects still pending`);
    if (status.pending.some(j => j.provider === "blob")) pendingBlob = true;
    console.log(JSON.stringify({ pathname, revision: verified.revision, hash: verified.hash,
      deleted: verified.deleted, state: status.state, pending: status.pending }));
  }
  if (action === "--activate") {
    if (pendingBlob && !allowPendingBlob) throw new Error("Blob replication is pending. Wait for catch-up, or explicitly use --allow-pending-blob for a Supabase-only bootstrap");
    await sql`update document_storage_control set mode = 'coordinator' where id = 1 and mode = 'frozen'`;
    console.log("Baseline activated. Set Worker STORAGE_MODE=live, deploy Worker, then set Vercel DOCUMENT_STORAGE=coordinator and redeploy the web app. Never reopen legacy writes after live commits.");
  } else {
    console.log(`Five document heads and their Supabase replicas verified.${pendingBlob ? " Blob replication is pending; dual replication is NOT complete." : ""} Legacy writes remain frozen.`);
  }
}
main().catch(error => {
  // Postgres errors can contain connection details; print only a code for driver errors.
  console.error(error?.code ? `Database failure: ${error.code}` : error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
}).finally(async () => { if (process.env.DATABASE_URL) await getSql().end({ timeout: 5 }); });
