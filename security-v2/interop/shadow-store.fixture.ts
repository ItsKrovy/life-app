import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { appendShadow, appendSms, deliverShadows, shadowSchema } from "../shadow-store.ts";
import { openShadow, privateWorkspace, readWorkspace, sealShadow, shadowDigest, shadowPaths, workspace } from "../shadow.ts";
import { newVaultKey } from "../vault.ts";

export async function rehearseShadows(source: Sql, replica: Sql) {
  await Promise.all([source.unsafe(shadowSchema), replica.unsafe(shadowSchema)]);
  const key = newVaultKey(), account = randomUUID();
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const scope = { ...workspace, keyEpoch: 1 };
  const rows: [string, string | null][] = shadowPaths.map(path => [path, JSON.stringify({ marker: "private:" + path, minor: "9134762012" })]);
  const first = await sealShadow(key, account, { ...scope, revision: 1, previous: null, operationId: randomUUID() }, encode(rows));
  const saved = await appendShadow(source, first, true);
  assert.ok(saved);
  assert.deepEqual(await appendShadow(source, first, true), saved);
  const second = () => sealShadow(key, account, { ...scope, ...privateWorkspace, revision: 2, previous: saved.digest, operationId: randomUUID() },
    encode(rows.with(0, [rows[0][0], null])));
  const contenders = await Promise.all([second(), second()]);
  const replies = await Promise.all(contenders.map(candidate => appendShadow(source, candidate, true)));
  assert.equal(replies.filter(Boolean).length, 1);
  const winner = contenders[replies.findIndex(Boolean)];
  assert.equal(await appendShadow(source, { ...winner, operationId: first.operationId }, true), null);
  assert.equal(await appendShadow(source, { ...winner, revision: 3, operationId: randomUUID() }, true), null);
  const downgrade = await sealShadow(key, account, { ...scope, revision: 3,
    previous: await shadowDigest(winner), operationId: randomUUID() }, encode(rows));
  assert.equal(await appendShadow(source, downgrade, true), null);
  assert.deepEqual(await appendShadow(source, first, true), saved);
  const sms = await sealShadow(key, account, { kind: "sms", recordId: "inbox", keyEpoch: 1, revision: 1,
    previous: null, operationId: randomUUID() }, encode({ amountMinor: 789025, balanceMinor: 98765432, message: "FICTIONAL CAFE" }));
  // A different operation claiming an already stored nonce must not enter
  // either table. Replays of the exact accepted envelope remain idempotent.
  const claim = (part: string, prior: string) => part.replace(part.split(".")[1], prior.split(".")[1]);
  assert.equal(await appendSms(source, { ...sms, parts: [claim(sms.parts[0], first.parts[0])] }, true), null);
  const accepted = await appendSms(source, sms, true);
  assert.ok(accepted);
  assert.deepEqual(await appendSms(source, sms, true), accepted);
  assert.equal(await appendSms(source, { ...sms, batchId: "c".repeat(32) }, true), null);
  assert.equal(await appendSms(source, { ...sms, operationId: randomUUID() }, true), null);
  const multi = await sealShadow(key, account, { ...privateWorkspace, keyEpoch: 1, revision: 3,
    previous: await shadowDigest(winner), operationId: randomUUID() }, encode(rows.with(1, [rows[1][0], JSON.stringify("x".repeat(66000))])));
  const overlap = { ...multi, parts: multi.parts.with(1, claim(multi.parts[1], sms.parts[0])) };
  assert.equal(await appendShadow(source, overlap, true), null);
  await assert.rejects(appendSms(source, first, true));
  await assert.rejects(appendShadow(source, sms, true));
  await assert.rejects(deliverShadows(source, async () => { throw new Error("offline"); }));
  await deliverShadows(source, async () => false);
  const deliveries: string[] = [];
  await deliverShadows(source, async id => { deliveries.push(id); return true; });
  await deliverShadows(source, async () => assert.fail("Acknowledged effect sent twice"));
  assert.deepEqual(deliveries.sort(), [first.operationId, winner.operationId, sms.operationId].sort());
  const read = async (sql: Sql) => JSON.stringify([
    ...await sql`select * from life_shadow_v1 order by revision`,
    ...await sql`select * from life_shadow_sms_v1 order by sequence`,
  ]);
  const backup = await read(source);
  for (const value of [...shadowPaths, "private:", "9134762012", "98765432", "FICTIONAL CAFE"]) assert.ok(!backup.includes(value));
  for (const { envelope } of JSON.parse(backup)) {
    if (envelope.kind === "sms") await appendSms(replica, envelope, false);
    else await appendShadow(replica, envelope, false);
  }
  assert.ok(await read(replica) === backup);
  // Rehearse the upgrade from an older synthetic database with no index.
  await replica`drop table life_shadow_nonces_v1`;
  await replica.unsafe(shadowSchema);
  await replica.unsafe(shadowSchema);
  assert.equal(await appendShadow(replica, overlap, false), null);
  assert.ok(await appendShadow(replica, multi, false));
  assert.ok(await appendShadow(source, multi, false));
  assert.ok(await read(replica) === await read(source));
  const [base, current, restoredMulti, receipt] = JSON.parse(await read(replica)).map((row: { envelope: unknown }) => row.envelope);
  assert.deepEqual(await openShadow(key, account, { ...privateWorkspace, keyEpoch: 1 }, restoredMulti),
    await openShadow(key, account, { ...privateWorkspace, keyEpoch: 1 }, multi));
  assert.equal(current.previous, await shadowDigest(base));
  assert.deepEqual(readWorkspace(await openShadow(key, account, scope, base)), rows);
  assert.equal(readWorkspace(await openShadow(key, account, { ...scope, ...privateWorkspace }, current))[0][1], null);
  const observation = await openShadow(key, account, { kind: "sms", recordId: "inbox", keyEpoch: 1 }, receipt);
  assert.ok(JSON.parse(new TextDecoder().decode(observation)).balanceMinor === 98765432);
  await assert.rejects(openShadow(key, account, scope, { ...current, recordId: workspace.recordId }));
  current.parts[0] = base.parts[0];
  await assert.rejects(openShadow(key, account, { ...scope, ...privateWorkspace }, current));
  key.fill(0);
}
