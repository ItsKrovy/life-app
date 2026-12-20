import type { Sql } from "postgres";
import { parseShadow, shadowDigest, type Shadow } from "./shadow.ts";

// Installed only in the verified synthetic application database. The legacy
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
  )
`;

export function parseWorkspaceShadow(input: unknown) {
  const h = parseShadow(input);
  if (h.kind !== "workspace" || h.recordId !== "life" || h.keyEpoch !== 1) throw new Error("invalid_shadow");
  return h;
}

export async function appendShadow(sql: Sql, input: Shadow, realtime: boolean) {
  const h = parseWorkspaceShadow(input);
  const digest = await shadowDigest(h);

  return sql.begin(async tx => {
    const envelope = tx.json(h);
    // Serialize the empty-head case as well as subsequent CAS decisions.
    await tx`lock table life_shadow_v1 in share row exclusive mode`;
    const [receipt] = await tx`select envelope = ${envelope}::jsonb as same from life_shadow_v1
      where operation_id = ${h.operationId}`;
    if (receipt) return receipt.same ? { revision: h.revision, digest } : null;
    const [last] = await tx`select revision, digest from life_shadow_v1 order by revision desc limit 1`;
    if (h.revision !== (last?.revision ?? 0) + 1 || h.previous !== (last?.digest ?? null)) return null;
    await tx`insert into life_shadow_v1 values (${h.revision}, ${h.operationId}, ${digest}, ${envelope}::jsonb, ${realtime})`;
    return { revision: h.revision, digest };
  });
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
    await tx`lock table life_shadow_sms_v1 in share row exclusive mode`;
    const [existing] = await tx`select envelope = ${tx.json(h)}::jsonb as same from life_shadow_sms_v1
      where operation_id = ${h.operationId}`;
    if (existing && !existing.same) return null;
    if (!existing) await tx`insert into life_shadow_sms_v1(operation_id, digest, envelope, notify_pending)
      values (${h.operationId}, ${digest}, ${tx.json(h)}, ${realtime})`;
    return { operationId: h.operationId, digest };
  });
}

export async function deliverShadows(sql: Sql, publish: (operationId: string) => Promise<boolean>) {
  // A provider timeout or process exit leaves the operation available to the
  // next retry. Consumers deduplicate by operation ID.
  for (const table of ["life_shadow_v1", "life_shadow_sms_v1"]) {
    const rows = await sql`select operation_id from ${sql(table)} where notify_pending order by operation_id limit 16`;
    for (const { operation_id } of rows) {
      if (!await publish(operation_id)) return;
      await sql`update ${sql(table)} set notify_pending = false where operation_id = ${operation_id}`;
    }
  }
}
