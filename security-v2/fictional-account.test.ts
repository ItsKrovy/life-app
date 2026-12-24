import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { OAuth2Client } from "google-auth-library";
import { FictionalAccount } from "./fictional-account.ts";
import { GoogleOwnerProof } from "./owner.ts";
import { startLogin, startRegistration } from "./pake-client.ts";
import {
  decodeBalance, decodeBase64Url, deriveAccountKeys, encodeBalance, encodeBase64Url, generateSecretKey,
  newVaultKey, open, seal, unwrapVaultKey, wrapVaultKey,
} from "./vault.ts";

const audience = "fictional-client.apps.googleusercontent.com";
const issuer = "https://accounts.google.com";
const provider = new OAuth2Client();
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicPem = publicKey.export({ format: "pem", type: "spki" }).toString();
const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const ownerProof = new GoogleOwnerProof(audience, async (jwt, expected) =>
  (await provider.verifySignedJwtWithCertsAsync(jwt, { fictional: publicPem }, expected, [issuer])).getPayload());
const ownerIds = ["fictional-owner-a", "fictional-owner-b", "fictional-owner-c"];
const password = "fictional passphrase";
const wrapContext = { purpose: "vault-key", accountId: "fictional", recordId: "default-vault", keyEpoch: 1, revision: 1 } as const;
const balanceContext = { purpose: "balance", accountId: "fictional", recordId: "spending", keyEpoch: 1, revision: 1 } as const;

function googleJwt(sub: string, nonce: string, overrides: Record<string, unknown> = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const stringify = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const claims = { iss: issuer, aud: audience, sub, nonce, iat: now - 60, exp: now + 300,
    email: `${sub}@example.invalid`, email_verified: true, ...overrides };
  const body = stringify({ alg: "RS256", kid: "fictional", typ: "JWT" }) + "." + stringify(claims);
  return body + "." + sign("RSA-SHA256", Buffer.from(body), key).toString("base64url");
}

async function register() {
  let instant = Date.now();
  const { account, bootstrapToken } = await FictionalAccount.create(ownerProof, () => instant);
  const secretKey = generateSecretKey();
  const salt = decodeBase64Url(account.salt);
  const keys = await deriveAccountKeys(password, secretKey, salt);
  const registration = await startRegistration(keys.authentication);
  assert.throws(() => account.startRegistration("wrong-bootstrap", registration.registrationRequest));
  const registrationResponse = account.startRegistration(bootstrapToken, registration.registrationRequest);
  const record = registration.finish(registrationResponse);
  const vaultKey = newVaultKey();
  const wrapper = await wrapVaultKey(keys.unlock, wrapContext, vaultKey);
  account.finishRegistration(bootstrapToken, record, wrapper);
  assert.throws(() => account.finishRegistration(bootstrapToken, record, wrapper), /Bootstrap denied/u);
  const protocol = [registration.registrationRequest, registrationResponse, record, wrapper].join(".");
  for (const value of [password, secretKey, encodeBase64Url(keys.authentication), encodeBase64Url(keys.unlock), encodeBase64Url(vaultKey)]) {
    assert.ok(!protocol.includes(value));
  }
  return { account, secretKey, salt, keys, vaultKey, now: () => instant, advance: (ms: number) => { instant += ms; } };
}

async function establish(account: FictionalAccount, authentication: Uint8Array, platform: "web" | "android" | "windows" = "web", googleGrant?: string) {
  const client = await startLogin(authentication);
  const { challenge, loginResponse } = account.startLogin(client.startLoginRequest);
  const finish = client.finish(loginResponse);
  return { ...account.finishLogin(challenge, finish, platform, googleGrant), challenge, finish };
}

test("OPAQUE tests both secrets and the peer proof, denies replay and limits starts", async () => {
  const { account, keys, secretKey, salt, advance } = await register();
  const valid = await establish(account, keys.authentication);
  assert.throws(() => account.finishLogin(valid.challenge, valid.finish, "windows"), /challenge/u);
  for (const incorrect of [
    await deriveAccountKeys("bad password", secretKey, salt),
    await deriveAccountKeys(password, generateSecretKey(), salt),
  ]) {
    await assert.rejects(establish(account, incorrect.authentication), /Authentication failed/u);
  }
  const client = await startLogin(keys.authentication);
  const next = account.startLogin(client.startLoginRequest);
  const otherClient = await startLogin(keys.authentication);
  const other = account.startLogin(otherClient.startLoginRequest);
  const tampered = decodeBase64Url(other.loginResponse);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => otherClient.finish(encodeBase64Url(tampered)), /Authentication failed/u);
  const finish = client.finish(next.loginResponse);
  assert.throws(() => account.finishLogin(other.challenge, finish, "web"));
  advance(121_000);
  assert.throws(() => account.finishLogin(next.challenge, finish, "web"), /challenge/u);
  for (let i = 0; i < 10; i++) account.startLogin(client.startLoginRequest);
  assert.throws(() => account.startLogin(client.startLoginRequest), /Try again later/u);
});

test("ciphertext-only fictional document with scoped access, renewal, revocation and logout", async () => {
  const { account, keys, vaultKey, advance } = await register();
  const first = await establish(account, keys.authentication);
  const second = await establish(account, keys.authentication, "windows");
  const envelope = await seal(vaultKey, balanceContext, encodeBalance(87654321n));
  assert.throws(() => account.saveFictionalBalance(first.refresh, 1, envelope), /Invalid session/u);
  assert.throws(() => account.saveFictionalBalance(first.access, 1, "87654321"));
  account.saveFictionalBalance(first.access, 1, envelope);
  assert.throws(() => account.saveFictionalBalance(first.access, 1, envelope), /revision conflict/u);
  assert.throws(() => account.saveFictionalBalance(first.access, 2, envelope), /Invalid fictional balance/u);
  const read = account.readVault(second.access);
  assert.ok(!JSON.stringify(read).includes("87654321"));
  const key = await unwrapVaultKey(keys.unlock, wrapContext, read.wrapper);
  assert.equal(decodeBalance(await open(key, balanceContext, read.balance!.ciphertext)), 87654321n);
  assert.deepEqual(account.listDevices(first.access).map(device => device.platform), ["web", "windows"]);

  const rotated = account.refresh(second.refresh);
  assert.throws(() => account.refresh(second.refresh), /Invalid session/u);
  assert.throws(() => account.readVault(second.access), /Invalid session/u);
  account.revokeDevice(first.access, second.deviceId);
  assert.throws(() => account.readVault(rotated.access), /Invalid session/u);
  assert.throws(() => account.refresh(rotated.refresh), /Invalid session/u);
  advance(16 * 60_000);
  assert.throws(() => account.readVault(first.access), /Invalid session/u);
  const remaining = account.refresh(first.refresh);
  assert.throws(() => account.removeOwner(remaining.access, "irrelevant"), /Reauthentication required/u);
  account.logout(remaining.access);
  assert.throws(() => account.refresh(remaining.refresh), /Invalid session/u);
  assert.throws(() => account.readVault(remaining.access), /Invalid session/u);
});

test("Google verification checks signed claims and each of three independently enrolled subjects", async () => {
  const { account, keys, now, advance } = await register();
  const web = await establish(account, keys.authentication);
  await assert.rejects(establish(account, keys.authentication, "android"), /Authentication failed/u);
  assert.throws(() => account.beginOwnerEnrollment("anonymous"), /Invalid session/u);
  for (const sub of ownerIds) {
    const nonce = account.beginOwnerEnrollment(web.access);
    await account.finishOwnerEnrollment(web.access, nonce, googleJwt(sub, nonce), `${sub}@example.invalid`);
  }
  assert.deepEqual(account.listOwners(web.access), ownerIds);
  const android: Awaited<ReturnType<typeof establish>>[] = [];
  const grants = [];
  for (const sub of ownerIds) {
    const nonce = account.beginGoogleVerification();
    // An address change does not change the authorization decision after enrollment.
    const jwt = googleJwt(sub, nonce, { email: "changed-address@example.invalid" });
    const grant = await account.verifyOwner(nonce, jwt);
    await assert.rejects(account.verifyOwner(nonce, jwt), /challenge/u);
    grants.push(grant);
  }
  for (const grant of grants) android.push(await establish(account, keys.authentication, "android", grant));
  for (const session of android) assert.equal(account.readVault(session.access).balance, null);
  await assert.rejects(establish(account, keys.authentication, "android", grants[0]), /challenge/u);
  const unknownNonce = account.beginGoogleVerification();
  await assert.rejects(account.verifyOwner(unknownNonce, googleJwt("unknown", unknownNonce, {
    email: `${ownerIds[0]}@example.invalid`,
  })), /Unauthorized Google identity/u);
  for (const overrides of [
    { aud: "other-client" }, { iss: "https://other.invalid" }, { nonce: "wrong" },
    { exp: Math.floor(now() / 1000) - 1 }, { sub: "" },
  ]) {
    const nonce = account.beginGoogleVerification();
    await assert.rejects(account.verifyOwner(nonce, googleJwt(ownerIds[0], nonce, overrides)));
  }
  const forgedNonce = account.beginGoogleVerification();
  await assert.rejects(account.verifyOwner(forgedNonce, googleJwt(ownerIds[0], forgedNonce, {}, otherKey)));
  const unverifiedNonce = account.beginOwnerEnrollment(web.access);
  await assert.rejects(account.finishOwnerEnrollment(web.access, unverifiedNonce,
    googleJwt("unverified", unverifiedNonce, { email_verified: false }), "unverified@example.invalid"));

  account.removeOwner(web.access, ownerIds[0]);
  assert.throws(() => account.readVault(android[0].access), /Invalid session/u);
  assert.throws(() => account.refresh(android[0].refresh), /Invalid session/u);
  assert.equal(account.readVault(android[1].access).balance, null);
  advance(24 * 60 * 60_000 + 1);
  assert.throws(() => account.refresh(android[1].refresh), /Invalid session/u);
  assert.ok(account.refresh(web.refresh));
  advance(7 * 24 * 60 * 60_000 + 1);
  assert.throws(() => account.refresh(web.refresh), /Invalid session/u);
});

test("password change replaces the OPAQUE registration and wrapper together and preserves encrypted data", async () => {
  const { account, keys, secretKey, vaultKey } = await register();
  const old = await establish(account, keys.authentication);
  const previous = await seal(vaultKey, balanceContext, encodeBalance(82714861n));
  account.saveFictionalBalance(old.access, 1, previous);
  const inflight = await startLogin(keys.authentication);
  const stale = account.startLogin(inflight.startLoginRequest);
  const staleProof = inflight.finish(stale.loginResponse);
  const change = account.beginPasswordChange(old.access);
  const nextPassword = "fictional password after the change";
  const next = await deriveAccountKeys(nextPassword, secretKey, decodeBase64Url(change.salt));
  const registration = await startRegistration(next.authentication);
  const response = account.startPasswordChangeRegistration(old.access, change.id, registration.registrationRequest);
  const wrapper = await wrapVaultKey(next.unlock, { ...wrapContext, revision: change.revision }, vaultKey);
  assert.throws(() => account.finishPasswordChange(old.access, change.id, registration.finish(response), "invalid"));
  assert.equal(account.readVault(old.access).credentialRevision, 1);

  const retry = account.beginPasswordChange(old.access);
  const retryKeys = await deriveAccountKeys(nextPassword, secretKey, decodeBase64Url(retry.salt));
  const retryRegistration = await startRegistration(retryKeys.authentication);
  const retryResponse = account.startPasswordChangeRegistration(old.access, retry.id, retryRegistration.registrationRequest);
  const retryContext = { ...wrapContext, revision: retry.revision };
  const retryWrapper = await wrapVaultKey(retryKeys.unlock, retryContext, vaultKey);
  account.finishPasswordChange(old.access, retry.id, retryRegistration.finish(retryResponse), retryWrapper);
  assert.notEqual(wrapper, retryWrapper);
  assert.equal(account.salt, retry.salt);
  assert.throws(() => account.refresh(old.refresh), /Invalid session/u);
  assert.throws(() => account.finishLogin(stale.challenge, staleProof, "web"), /challenge/u);
  await assert.rejects(establish(account, keys.authentication), /Authentication failed/u);
  const latest = await establish(account, retryKeys.authentication);
  const restored = account.readVault(latest.access);
  assert.equal(restored.credentialRevision, 2);
  const key = await unwrapVaultKey(retryKeys.unlock, retryContext, restored.wrapper);
  assert.equal(restored.balance!.ciphertext, previous);
  assert.equal(decodeBalance(await open(key, balanceContext, previous)), 82714861n);
});
