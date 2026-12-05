import assert from "node:assert/strict";
import test from "node:test";
import { decryptObservations, encryptObservations, rotateObservationBatch } from "./balance-migration.ts";
import { newVaultKey } from "./vault.ts";

test("a fictional observation batch authenticates its inventory, ordering, revision and predecessor", async () => {
  const key = newVaultKey();
  const context = { accountId: "fictional-spending", keyEpoch: 1, revision: 1 };
  const record = { id: "fictional-receipt-one", date: "2026-11-18", occurredAt: "2026-11-18T10:00:00Z",
    recordedAt: "2026-11-20T11:00:00Z", sequence: 2, direction: "expense", amount: 123.45, balance: -6214.89 } as const;
  const records = [record, { ...record, id: "fictional-receipt-two", sequence: 1 }];
  const first = await encryptObservations(key, context, "manifest-1", null, records);
  assert.doesNotMatch(JSON.stringify(first), /fictional-receipt|6214\.89|123\.45|2026-11-18/u);
  const result = await decryptObservations(key, context, "manifest-1", null, first);
  assert.equal(result.observations[0].balanceMinor, -621489n);
  assert.equal(result.observations[0].amountMinor, 12345n);
  assert.deepEqual(result.observations.map(item => item.sequence), [2, 1]);
  const next = { ...context, revision: 2 };
  const second = await encryptObservations(key, next, "manifest-2", result.manifestDigest, [record]);
  await assert.rejects(decryptObservations(key, next, "manifest-2", null, second));
  await assert.rejects(decryptObservations(key, next, "manifest-1", null, first));
  await assert.rejects(decryptObservations(key, context, "manifest-1", null, { ...first, items: first.items.slice(1) }));
  await assert.rejects(decryptObservations(key, context, "manifest-1", null, { ...first, items: first.items.toReversed() }));
  await assert.rejects(encryptObservations(key, context, "manifest-1", null, [record, record]));
  await assert.rejects(encryptObservations(key, context, "manifest-1", null, [{ ...record, balance: 1.001 }]));
  assert.equal((await decryptObservations(key, next, "manifest-2", result.manifestDigest, second)).observations.length, 1);
  const replacementKey = newVaultKey();
  const source = { key, metadata: context, batchId: "manifest-1", predecessor: null, batch: first };
  const replacement = { key: replacementKey, metadata: { ...context, keyEpoch: 2, revision: 2 }, batchId: "manifest-rotated" };
  const rotated = await rotateObservationBatch(source, replacement);
  assert.equal(rotated.predecessor, result.manifestDigest);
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
