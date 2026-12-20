import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { publicVault, rewrap, validInitialVault } from "./authority/vault.ts";
import { createVault, openVault, replaceVaultCredential } from "./production/portal-vault.ts";
import { decodeBase64Url, deriveAccountKeys, encodeBase64Url, newVaultKey } from "./vault.ts";

test("the shared native response opens in the portal with either input", async () => {
  const response = JSON.parse(await readFile(new URL("./interop/fixtures/vault-access.json", import.meta.url), "utf8"));
  const keys = await deriveAccountKeys(" тест ", "LA1" + "-00000".repeat(8), decodeBase64Url(response.salt));
  const code = "LV1-" + encodeBase64Url(new Uint8Array(32));
  for (const source of [keys.unlock, code]) {
    const key = await openVault(response.vault, source);
    assert.ok(key.length === 32 && key.every(byte => byte === 7));
    key.fill(0);
  }
  keys.authentication.fill(0);
  keys.unlock.fill(0);
});

test("rewrap requires the current revision's approval and preserves independent recovery", async () => {
  const original = newVaultKey(), backup = newVaultKey(), next = newVaultKey();
  const stored = { ...await createVault(original, backup), revision: 1 };
  assert.ok(validInitialVault(stored));
  assert.ok(!validInitialVault({ ...stored, wrappedKey: stored.recoveryWrappedKey }));
  assert.ok(!validInitialVault({ ...stored, recoveryWrappedKey: "1.bad.invalid" }));
  const record = publicVault(stored)!;
  const change = await replaceVaultCredential(record, original, next);
  const other = { ...await createVault(original, backup), revision: 1 };
  assert.ok(!rewrap(other, change));
  assert.ok(!rewrap(stored, { ...change, verifier: stored.verifier }));
  assert.ok(!rewrap(stored, { ...change, wrappedKey: stored.wrappedKey }));
  const updated = rewrap(stored, change)!;
  assert.equal(updated.revision, 2);
  const recovery = "LV1-" + encodeBase64Url(backup);
  const key = await openVault(record, original);
  const rotated = publicVault(updated)!;
  assert.ok((await openVault(rotated, recovery)).every((b, i) => key[i] === b));
  assert.ok((await openVault(rotated, next)).every((b, i) => key[i] === b));
  await assert.rejects(openVault(rotated, original));
  await assert.rejects(openVault({ ...rotated, revision: 1 }, next));
  await assert.rejects(openVault({ ...rotated, accountId: other.accountId }, recovery));
  const further = await replaceVaultCredential(rotated, recovery, newVaultKey());
  assert.ok(!rewrap(updated, { ...further, approval: change.approval }));
  assert.equal(rewrap(updated, further)?.revision, 3);
});
