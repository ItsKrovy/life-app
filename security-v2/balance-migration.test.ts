import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { decryptObservations, encryptObservations, projectDailyBalances, rotateObservationBatch } from "./balance-migration.ts";
import { encodeBalance, encodeBase64Url, newVaultKey, seal } from "./vault.ts";

test("a fictional observation batch authenticates its inventory, ordering, revision and predecessor", async () => {
  const key = newVaultKey();
  const context = { accountId: "fictional-spending", keyEpoch: 1, revision: 1 };
  const record = { id: "fictional-receipt-one", date: "2026-11-18", occurredAt: "2026-11-18T10:00:00Z",
    recordedAt: "2026-11-20T11:00:00Z", sequence: 2, direction: "expense", amount: 123.45, balance: -6214.89 } as const;
  const records = [record, { ...record, id: "fictional-receipt-two", sequence: 1 }];
  const first = await encryptObservations(key, context, "manifest-1", null, records);
  assert.equal(first.version, 2);
  assert.doesNotMatch(JSON.stringify(first), /fictional-receipt|6214\.89|123\.45|2026-11-18/u);
  const result = await decryptObservations(key, context, "manifest-1", null, first);
  assert.equal(result.observations[0].balanceMinor, -621489n);
  assert.equal(result.observations[0].amountMinor, 12345n);
  assert.deepEqual(result.observations.map(item => item.sequence), [2, 1]);
  const next = { ...context, revision: 2 };
  const second = await encryptObservations(key, next, "manifest-2", result.manifestDigest, [record]);
  assert.ok(first.items.every(item => item.id !== second.items[0].id));
  await assert.rejects(decryptObservations(key, next, "manifest-2", null, second));
  await assert.rejects(decryptObservations(key, next, "manifest-1", null, first));
  await assert.rejects(decryptObservations(key, context, "manifest-1", null, { ...first, items: first.items.slice(1) }));
  await assert.rejects(decryptObservations(key, context, "manifest-1", null, { ...first, items: first.items.toReversed() }));
  await assert.rejects(decryptObservations(key, context, "manifest-1", null, { ...first, version: 1 }));
  await assert.rejects(encryptObservations(key, context, "manifest-1", null, [record, record]), /Duplicate balance receipt/);
  await assert.rejects(encryptObservations(key, context, "manifest-1", null, [record, record]));
  await assert.rejects(encryptObservations(key, context, "manifest-1", null, [{ ...record, balance: 1.001 }]));
  assert.equal((await decryptObservations(key, next, "manifest-2", result.manifestDigest, second)).observations.length, 1);
  const replacementKey = newVaultKey();
  const source = { key, metadata: context, batchId: "manifest-1", predecessor: null, batch: first };
  const replacement = { key: replacementKey, metadata: { ...context, keyEpoch: 2, revision: 2 }, batchId: "manifest-rotated" };
  const rotated = await rotateObservationBatch(source, replacement);
  assert.equal(rotated.predecessor, result.manifestDigest);
  assert.ok(rotated.batch.items.every(item => first.items.every(prior => prior.id !== item.id)));
  assert.deepEqual(
    (await decryptObservations(replacementKey, replacement.metadata, replacement.batchId, rotated.predecessor, rotated.batch)).observations,
    result.observations,
  );
  await assert.rejects(decryptObservations(key, replacement.metadata, replacement.batchId, rotated.predecessor, rotated.batch));
  await assert.rejects(rotateObservationBatch(source, { ...replacement, key: key.slice() }), /Invalid balance key rotation/);
  await assert.rejects(rotateObservationBatch({ ...source, batch: { ...first, items: [] } }, replacement), /inventory mismatch/);
  replacementKey.fill(0);
  key.fill(0);
});

test("verified observations project local days in minor units and reconcile late arrivals", async () => {
  const key = newVaultKey();
  const context = { accountId: "fictional-cycle", keyEpoch: 1, revision: 1 };
  const receipts = [
    { id: "late", date: "2026-11-20", occurredAt: "2026-11-20T17:00:00+08:00", recordedAt: "2026-11-23T12:00:00+08:00",
      balance: 3.17, direction: "expense", amount: 97.11, sequence: 2 },
    { id: "first", date: "2026-11-20", occurredAt: "2026-11-20T09:00:00Z", recordedAt: "2026-11-20T09:00:00Z",
      balance: 100.28, direction: "income", amount: 20.40, sequence: 1 },
    { id: "tomorrow", date: "2026-11-22", occurredAt: "2026-11-21T23:00:00Z", recordedAt: "2026-11-21T23:00:00Z",
      balance: 51.19, direction: "income", amount: 48.02, sequence: 3 },
  ] as const;
  const batch = await encryptObservations(key, context, "manifest-cycle", null, receipts);
  const verified = await decryptObservations(key, context, "manifest-cycle", null, batch);
  assert.deepEqual(projectDailyBalances(verified.observations, ["2026-11-22", "2026-11-21", "2026-11-19", "2026-11-20"]), [
    { date: "2026-11-19", balanceMinor: null, observedOn: null },
    { date: "2026-11-20", balanceMinor: 317n, observedOn: "2026-11-20" },
    { date: "2026-11-21", balanceMinor: 317n, observedOn: "2026-11-20" },
    { date: "2026-11-22", balanceMinor: 5119n, observedOn: "2026-11-22" },
  ]);
  assert.throws(() => projectDailyBalances(verified.observations, ["2026-11-31"]), /Invalid projection date/);
  key.fill(0);
});

test("a legacy fictional batch can be opened and rotated to the new record format", async () => {
  const oldKey = newVaultKey();
  const newKey = newVaultKey();
  const metadata = { accountId: "fictional-legacy", keyEpoch: 1, revision: 1 };
  const receiptId = "old-fictional-receipt";
  const id = createHash("sha256").update(receiptId).digest("hex");
  const plaintext = new TextEncoder().encode(JSON.stringify({ receiptId,
    localDate: "2026-11-18", occurredAt: "2026-11-18T10:00:00Z", recordedAt: "2026-11-20T11:00:00Z",
    sequence: 1, direction: "income", amountMinor: "610", balanceMinor: encodeBase64Url(encodeBalance(2999n)),
  }));
  const ciphertext = await seal(oldKey, { ...metadata, recordId: id, purpose: "balance" }, plaintext);
  const manifest = await seal(oldKey, { ...metadata, recordId: "manifest-legacy", purpose: "balance" }, new TextEncoder().encode(
    JSON.stringify({ previousManifestDigest: null, hashes: [[id, createHash("sha256").update(ciphertext).digest("hex")]] }),
  ));
  const old = { version: 1, keyEpoch: 1, revision: 1, manifest, items: [{ id, ciphertext }] } as const;
  const batch = { ...old, items: [...old.items] };
  const next = { key: newKey, metadata: { ...metadata, keyEpoch: 2, revision: 2 }, batchId: "manifest-fresh" };
  const rotated = await rotateObservationBatch({ key: oldKey, metadata, batchId: "manifest-legacy", predecessor: null, batch }, next);
  assert.equal(rotated.batch.version, 2);
  assert.notEqual(rotated.batch.items[0].id, id);
  await assert.rejects(decryptObservations(oldKey, metadata, "manifest-legacy", null, { ...batch, version: 2 }));
  assert.equal((await decryptObservations(newKey, next.metadata, next.batchId, rotated.predecessor, rotated.batch))
    .observations[0].balanceMinor, 2999n);
  oldKey.fill(0);
  newKey.fill(0);
});
