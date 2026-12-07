import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import {
  decodeBalance, decodeBase64Url, deriveAccountKeys, encodeBalance, encodeBase64Url, generateSecretKey,
  newCredentialSalt, newVaultKey, open, seal, unwrapVaultKey, wrapVaultKey,
} from "../vault.ts";

const wrapContext = { purpose: "vault-key", accountId: "fictional", recordId: "default-vault", keyEpoch: 1, revision: 1 } as const;
const balanceContext = { purpose: "balance", accountId: "fictional", recordId: "spending", keyEpoch: 1, revision: 1 } as const;
const fictionalBalance = -4139627n;

export async function writeFixture(filename: string) {
  // Mongolian, an astral code point, a decomposed character, and meaningful whitespace.
  const password = " Хийсвэр 🔐 e\u0301 ";
  const secret = generateSecretKey(), salt = newCredentialSalt();
  const keys = await deriveAccountKeys(password, secret, salt);
  const vaultKey = newVaultKey();
  const wrapper = await wrapVaultKey(keys.unlock, wrapContext, vaultKey);
  const ciphertext = await seal(vaultKey, balanceContext, encodeBalance(fictionalBalance));
  const fixture = [encodeBase64Url(new TextEncoder().encode(password)), secret, encodeBase64Url(salt),
    encodeBase64Url(keys.authentication), wrapper, ciphertext];
  await writeFile(filename, fixture.join("\n") + "\n", { mode: 0o600 });
}

export async function verifyFixture(input: string, output: string) {
  const [password, secret, salt, expectedAuthentication, originalWrapper, originalCiphertext] =
    (await readFile(input, "utf8")).trimEnd().split(/\r?\n/u);
  const keys = await deriveAccountKeys(new TextDecoder().decode(decodeBase64Url(password)), secret, decodeBase64Url(salt));
  assert.equal(encodeBase64Url(keys.authentication), expectedAuthentication);
  const originalKey = await unwrapVaultKey(keys.unlock, wrapContext, originalWrapper);
  const [wrapper, ciphertext] = (await readFile(output, "utf8")).trimEnd().split(/\r?\n/u);
  const key = await unwrapVaultKey(keys.unlock, wrapContext, wrapper);
  assert.deepEqual(key, originalKey);
  assert.equal(decodeBalance(await open(key, balanceContext, ciphertext)), fictionalBalance);
  assert.notEqual(wrapper, originalWrapper);
  assert.notEqual(ciphertext, originalCiphertext);
}

const [, , command, input, output, ...extra] = process.argv;
if (import.meta.main) {
  if (command === "write" && input && !output) await writeFixture(input);
  else if (command === "verify" && input && output && !extra.length) await verifyFixture(input, output);
  else throw new Error("Expected write INPUT or verify INPUT OUTPUT");
}
