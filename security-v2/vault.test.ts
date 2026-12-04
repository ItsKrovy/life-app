import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeBalance, decodeBase64Url, deriveAccountKeys, encodeBalance, encodeBase64Url, generateSecretKey,
  newCredentialSalt, newVaultKey, open, parseEnvelope, seal, unwrapVaultKey, wrapVaultKey, type RecordContext,
} from "./vault.ts";

const wrapContext: RecordContext = { purpose: "vault-key", accountId: "fictional", recordId: "default-vault", keyEpoch: 1, revision: 1 };
const balanceContext: RecordContext = { purpose: "balance", accountId: "fictional", recordId: "spending", keyEpoch: 1, revision: 1 };

test("independent derivations allow new-device recovery and password change", async () => {
  const password = "fictional passphrase ☃";
  const secretKey = generateSecretKey();
  const salt = newCredentialSalt();
  const keys = await deriveAccountKeys(password, secretKey, salt);
  const vaultKey = newVaultKey();
  const wrapper = await wrapVaultKey(keys.unlock, wrapContext, vaultKey);
  const ciphertext = await seal(vaultKey, balanceContext, encodeBalance(12345678n));
  const restored = JSON.parse(JSON.stringify({ salt: encodeBase64Url(salt), wrapper, ciphertext }));
  const restoredKeys = await deriveAccountKeys(password, secretKey, decodeBase64Url(restored.salt));
  assert.notDeepEqual(keys.authentication, keys.unlock);
  assert.deepEqual(keys, restoredKeys);
  await assert.rejects(unwrapVaultKey(restoredKeys.authentication, wrapContext, restored.wrapper));
  const restoredVaultKey = await unwrapVaultKey(restoredKeys.unlock, wrapContext, restored.wrapper);
  assert.equal(decodeBalance(await open(restoredVaultKey, balanceContext, restored.ciphertext)), 12345678n);

  const nextSalt = newCredentialSalt();
  const next = await deriveAccountKeys("synthetic replacement", secretKey, nextSalt);
  const nextContext = { ...wrapContext, revision: 2 };
  const newWrapper = await wrapVaultKey(next.unlock, nextContext, restoredVaultKey);
  await assert.rejects(unwrapVaultKey(keys.unlock, nextContext, newWrapper));
  const reopened = await unwrapVaultKey(next.unlock, nextContext, newWrapper);
  assert.equal(decodeBalance(await open(reopened, balanceContext, restored.ciphertext)), 12345678n);

  const rotatedContext = { ...balanceContext, keyEpoch: 2 };
  const rotated = newVaultKey();
  const rotatedBalance = await seal(rotated, rotatedContext, encodeBalance(12345678n));
  await assert.rejects(open(reopened, rotatedContext, rotatedBalance));
  assert.equal(decodeBalance(await open(rotated, rotatedContext, rotatedBalance)), 12345678n);
});

test("AEAD rejects tampering, an incorrect key, and metadata substitutions", async () => {
  const key = newVaultKey(), plain = encodeBalance(-9320001n);
  const wire = await seal(key, balanceContext, plain);
  const another = await seal(key, balanceContext, plain);
  assert.notDeepEqual(parseEnvelope(wire).iv, parseEnvelope(another).iv);
  const [version, iv, ciphertext] = wire.split(".");
  const bytes = decodeBase64Url(ciphertext);
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(open(key, balanceContext, [version, iv, encodeBase64Url(bytes)].join(".")));
  const ivBytes = decodeBase64Url(iv);
  ivBytes[0] ^= 1;
  await assert.rejects(open(key, balanceContext, [version, encodeBase64Url(ivBytes), ciphertext].join(".")));
  await assert.rejects(open(newVaultKey(), balanceContext, wire));
  for (const context of [
    { ...balanceContext, accountId: "other" },
    { ...balanceContext, recordId: "other" },
    { ...balanceContext, revision: 2 },
    { ...balanceContext, keyEpoch: 2 },
    { ...balanceContext, purpose: "vault-key" } as const,
  ]) {
    await assert.rejects(open(key, context, wire));
  }
  assert.throws(() => parseEnvelope(wire.replace(/^1/u, "2")));
  assert.throws(() => parseEnvelope(wire + "="));
  assert.equal(decodeBalance(await open(key, balanceContext, wire)), -9320001n);
});

test("bounded wire, input and money encoding", async () => {
  const salt = newCredentialSalt(), secret = generateSecretKey();
  assert.match(secret, /^LA1(?:-[0-9A-F]{5}){8}$/u);
  await assert.rejects(deriveAccountKeys("\uD800", secret, salt));
  await assert.rejects(deriveAccountKeys("fictional", secret + "\n", salt));
  await assert.rejects(deriveAccountKeys("fictional", secret, new Uint8Array(4)));
  assert.throws(() => decodeBase64Url("Zh"));
  for (const value of [-(2n ** 63n), 0n, 2n ** 63n - 1n]) {
    assert.equal(decodeBalance(encodeBalance(value)), value);
  }
  for (const value of ["MNT\n01", "MNT\n1\n", "MNT\n-0", "USD\n10", "MNT\n9223372036854775808"]) {
    assert.throws(() => decodeBalance(new TextEncoder().encode(value)));
  }
  assert.throws(() => encodeBalance(2n ** 63n));
  const key = newVaultKey();
  const maximum = new Uint8Array(65_536);
  const wire = await seal(key, balanceContext, maximum);
  assert.equal((await open(key, balanceContext, wire)).byteLength, maximum.byteLength);
  await assert.rejects(seal(key, balanceContext, new Uint8Array(maximum.byteLength + 1)));
});
