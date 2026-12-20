import type { Sql, TransactionSql } from "postgres";
import { parseShadow, privateWorkspace, shadowDigest, workspaceScope, type Shadow } from "./shadow.ts";

// Provisioned separately from normal document storage. The legacy
// documents writer and coordinator have no route for this append-only history.
export const shadowSchema = `
  CREATE TABLE IF NOT EXISTS life_shadow_v1 (
    revision integer PRIMARY KEY CHECK (revision > 0),
    operation_id text NOT NULL UNIQUE,
    digest text NOT NULL UNIQUE CHECK (digest ~ '^[a-f0-9]{64}$'),
    envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object' AND envelope ? 'parts' AND jsonb_typeof(envelope->'parts') = 'array'),
    notify_pending boolean NOT NULL
  );
  CREATE TABLE IF NOT EXISTS life_shadow_sms_v1 (
    sequence integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id text NOT NULL UNIQUE,
    digest text NOT NULL UNIQUE,
    envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object' AND envelope ? 'parts' AND jsonb_array_length(envelope->'parts') = 1),
    notify_pending boolean NOT NULL
  );
  CREATE TABLE IF NOT EXISTS life_shadow_nonces_v1 (
    key_epoch integer NOT NULL,
    nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{16}$'),
    digest text NOT NULL,
    PRIMARY KEY (key_epoch, nonce)
  );
  -- Rebuild missing reservations on startup, including older pilot histories.
  -- EXCEPT ALL keeps duplicate claims so a conflicting history fails closed.
  INSERT INTO life_shadow_nonces_v1 (key_epoch, nonce, digest)
  SELECT (envelope->>'keyEpoch')::integer, split_part(part, '.', 2), digest
    FROM (SELECT envelope, digest FROM life_shadow_v1 UNION ALL
          SELECT envelope, digest FROM life_shadow_sms_v1) history,
         jsonb_array_elements_text(envelope->'parts') AS parts(part)
  EXCEPT ALL SELECT key_epoch, nonce, digest FROM life_shadow_nonces_v1
`;

// Only the transition deployment uses this lease. An expired lease can
// reopen the unmodified source only while no encrypted head exists.
export const importSchema = `
  CREATE TABLE life_vault_import_v1 (
    singleton boolean PRIMARY KEY CHECK (singleton),
    lease uuid,
    expires_at timestamptz,
    CHECK ((lease IS NULL) = (expires_at IS NULL))
  );
  INSERT INTO life_vault_import_v1 (singleton) VALUES (true);
`;

// The one-owner store is pinned to a specific V2 authority. This SQL is
// emitted offline for review, never executed by the hub request handler.
export function vaultSchema(authority: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(authority)) throw new Error("Invalid authority");
  return `BEGIN;
    CREATE TABLE life_vault_identity_v1 (singleton boolean PRIMARY KEY CHECK (singleton), authority uuid NOT NULL);
    INSERT INTO life_vault_identity_v1 VALUES (true, '${authority}');
    ${importSchema}
    ${shadowSchema};
    ALTER TABLE life_shadow_v1 ADD CONSTRAINT private_workspace_only
      CHECK ((envelope->>'recordId') IS NOT DISTINCT FROM 'life-private');
    COMMIT;
`;
}

export async function checkVaultStore(sql: Sql, authority: string, synthetic = false) {
  const [row] = await sql`select authority = ${authority}::uuid as matches,
    to_regclass('life_auth.account') is not null as issuer,
    to_regclass('documents') is not null as legacy,
    to_regclass('life_shadow_nonces_v1') is not null and to_regclass('life_shadow_sms_v1') is not null and
      exists(select 1 from pg_constraint where conrelid = 'life_shadow_v1'::regclass and
        conname = 'private_workspace_only' and convalidated) as ready
    from life_vault_identity_v1 where singleton`;
  if (!row?.matches || row.issuer || (!synthetic && row.legacy) || !row.ready)
    throw new Error("Unexpected vault database");
}

// One vault per database. Workspace parts and SMS use the same key.
// Reserve the complete set only after accepting the operation and predecessor.
async function reserveNonces(tx: TransactionSql, h: Shadow, digest: string) {
  const nonces = h.parts.map(part => part.split(".")[1]);
  // Database-local transaction locks serialize all app writers without
  // granting the hub UPDATE or DELETE on ciphertext or nonce history.
  await tx`select pg_advisory_xact_lock(1818846821, 3)`;
  const [used] = await tx`select 1 from life_shadow_nonces_v1
    where key_epoch = ${h.keyEpoch} and nonce in ${tx(nonces)} limit 1`;
  if (used) return false;
  await tx`insert into life_shadow_nonces_v1 ${tx(nonces.map(nonce => ({ key_epoch: h.keyEpoch, nonce, digest })))}`;
  return true;
}

export function parseWorkspaceShadow(input: unknown) {
  const h = parseShadow(input);
  if (h.kind !== workspaceScope(h.recordId).kind || h.keyEpoch !== 1) throw new Error("invalid_shadow");
  return h;
}

export async function appendShadow(sql: Sql, input: Shadow, realtime: boolean, importLease?: string) {
  const h = parseWorkspaceShadow(input);
  const digest = await shadowDigest(h);

  return sql.begin(async tx => {
    const envelope = tx.json(h);
    // Serialize the empty-head case as well as subsequent CAS decisions.
    await tx`select pg_advisory_xact_lock(1818846821, 1)`;
    if (importLease !== undefined) {
      const [lease] = await tx`select singleton from life_vault_import_v1 where singleton
        and lease = ${importLease}::uuid and expires_at > clock_timestamp() for update`;
      if (!lease || h.revision !== 1 || h.recordId !== privateWorkspace.recordId) return null;
    }
    const [receipt] = await tx`select envelope = ${envelope}::jsonb as same from life_shadow_v1
      where operation_id = ${h.operationId}`;
    if (receipt) return receipt.same ? { revision: h.revision, digest } : null;
    const [last] = await tx`select revision, digest, envelope->>'recordId' as scope from life_shadow_v1 order by revision desc limit 1`;
    if (last?.scope === privateWorkspace.recordId && h.recordId !== last.scope) return null;
    if (h.revision !== (last?.revision ?? 0) + 1 || h.previous !== (last?.digest ?? null)) return null;
    if (!await reserveNonces(tx, h, digest)) return null;
    await tx`insert into life_shadow_v1 values (${h.revision}, ${h.operationId}, ${digest}, ${envelope}::jsonb, ${realtime})`;
    return { revision: h.revision, digest };
  });
}

// Native access alone does not establish Android ownership. Recheck the
// current platform-bound session before the hub reads an upload body.
export async function authorizeSmsDevice(issuer: string, authorization: string | null,
  send: (url: string, options: RequestInit) => Promise<Pick<Response, "ok" | "json">> = fetch) {
  const url = new URL(issuer);
  if (url.protocol !== "https:" || url.origin !== issuer) throw new Error("Invalid issuer");
  if (!authorization || !/^Bearer [a-zA-Z0-9_-]{43}$/u.test(authorization)) return false;
  const response = await send(url.origin + "/api/android/me", {
    headers: { Authorization: authorization }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  return response.ok && (await response.json()).platform === "android";
}

export function parseSmsShadow(input: unknown) {
  const h = parseShadow(input);
  if (h.kind !== "sms" || h.recordId !== "inbox" || h.keyEpoch !== 1 || h.revision !== 1 ||
      h.parts.length !== 1) throw new Error("invalid_shadow");
  return h;
}

export async function appendSms(sql: Sql, input: Shadow, realtime: boolean) {
  const h = parseSmsShadow(input);
  const digest = await shadowDigest(h);
  return sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(1818846821, 2)`;
    const [existing] = await tx`select envelope = ${tx.json(h)}::jsonb as same from life_shadow_sms_v1
      where operation_id = ${h.operationId}`;
    if (existing) return existing.same ? { operationId: h.operationId, digest } : null;
    if (!await reserveNonces(tx, h, digest)) return null;
    await tx`insert into life_shadow_sms_v1(operation_id, digest, envelope, notify_pending)
      values (${h.operationId}, ${digest}, ${tx.json(h)}, ${realtime})`;
    return { operationId: h.operationId, digest };
  });
}

export async function deliverShadows(sql: Sql, publish: (operationId: string) => Promise<boolean>, limit = 16) {
  // A provider timeout or process exit leaves the operation available to the
  // next retry. Consumers deduplicate by operation ID.
  for (const table of ["life_shadow_v1", "life_shadow_sms_v1"]) {
    const rows = await sql`select operation_id from ${sql(table)} where notify_pending order by ${sql(table === "life_shadow_v1" ? "revision" : "sequence")} limit ${limit}`;
    for (const { operation_id } of rows) {
      if (!await publish(operation_id)) return;
      await sql`update ${sql(table)} set notify_pending = false where operation_id = ${operation_id}`;
    }
  }
}
