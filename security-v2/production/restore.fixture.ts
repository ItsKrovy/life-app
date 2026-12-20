import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Sql } from "postgres";
import { AuthAuthority } from "../authority/auth.ts";
import { productionIdentity } from "../authority/profile.ts";
import { startLogin, startRegistration } from "../pake-client.ts";
import { openShadow, sealShadow, workspace } from "../shadow.ts";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey } from "../vault.ts";
import { openVault, replaceVaultCredential } from "./portal-vault.ts";

const code = () => randomBytes(32).toString("base64url");

// Restore just the durable owner and deployment into a freshly provisioned
// authority. No device, pending challenge, token or browser state is restored.
export async function rehearseRestore(source: Sql, clean: Sql, schema: string[], setup: string, stateKey: Buffer,
  recovery: string, vaultRecovery: string, unlock: Uint8Array<ArrayBuffer>) {
  const [snapshot] = await source`select row_to_json(a)::text as owner, d.id as deployment
    from life_auth.account a cross join life_auth.deployment d`;
  const backup = Buffer.from(JSON.stringify(snapshot));
  const expected = createHash("sha256").update(backup).digest("hex");
  const original = await openVault(JSON.parse(snapshot.owner).vault, unlock);
  const bytes = new TextEncoder().encode("isolated restore marker");
  const record = await sealShadow(original, JSON.parse(snapshot.owner).vault.accountId, {
    ...workspace, keyEpoch: 1, revision: 1, previous: null, operationId: randomUUID(),
  }, bytes);
  original.fill(0);
  assert.ok(!backup.includes(recovery) && !backup.includes(vaultRecovery));
  const dir = await mkdtemp(join(tmpdir(), "life-restore-"));
  const image = await (async () => {
    const path = join(dir, "owner.json");
    try {
      await writeFile(path, backup, { flag: "wx", mode: 0o600 });
      backup.fill(0);
      const copy = await readFile(path);
      try {
        assert.equal(createHash("sha256").update(copy).digest("hex"), expected);
        return JSON.parse(copy.toString());
      } finally { copy.fill(0); }
    } finally { await rm(dir, { recursive: true }); }
  })();
  await clean.begin(async tx => {
    for (const script of schema) await tx.unsafe(script);
    await tx`insert into life_auth.deployment(id) values (${image.deployment})`;
    await tx`insert into life_auth.account select * from json_populate_record(null::life_auth.account, ${image.owner}::text::json)`;
  });
  const auth = new AuthAuthority(clean, setup, stateKey, undefined, "production", true);
  const salt = decodeBase64Url((await auth.status()).salt);
  const prepare = async (factor: string) => {
    const keys = await deriveAccountKeys(code(), generateSecretKey(), salt);
    const client = await startRegistration(keys.authentication, productionIdentity);
    const pending = await auth.replacementStart(client.registrationRequest, { recovery: factor });
    const registration = client.finish(pending.response);
    const replacement = await replaceVaultCredential(pending.vault!, vaultRecovery, keys.unlock);
    const next = code();
    return { keys, finish: () => auth.replacementFinish(pending.challenge, registration, next, replacement) };
  };
  await assert.rejects(prepare(code()), { status: 401 });
  await assert.rejects(openVault(JSON.parse(image.owner).vault, "LV1-" + code()));
  const abandoned = await prepare(recovery);
  const contenders = await Promise.all([prepare(recovery), prepare(recovery)]);
  // Discard the responses. Attempt sign-in with each proposed credential to
  // determine what committed, without resubmitting a replacement.
  const results = await Promise.allSettled(contenders.map(c => c.finish()));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(abandoned.finish(), { status: 401 });
  await assert.rejects(prepare(recovery), { status: 401 });
  let successes = 0;
  for (const { keys, finish } of contenders) {
    await assert.rejects(finish(), { status: 401 });
    const login = await startLogin(keys.authentication, productionIdentity);
    const challenge = await auth.loginStart("web", login.startLoginRequest);
    let proof: string;
    try { proof = login.finish(challenge.response); }
    catch (error) { assert.equal((error as Error).message, "Authentication failed"); continue; }
    const session = await auth.loginFinish("web", challenge.challenge, proof);
    const { vault } = await auth.readVault("web", session.access);
    assert.equal(vault!.revision, JSON.parse(image.owner).vault.revision + 1);
    for (const input of [keys.unlock, vaultRecovery]) {
      const key = await openVault(vault!, input);
      try {
        const recovered = await openShadow(key, vault!.accountId, record, record);
        assert.ok(Buffer.from(recovered).equals(bytes));
        recovered.fill(0);
      } finally { key.fill(0); }
    }
    successes++;
  }
  assert.equal(successes, 1);
  for (const { keys } of [...contenders, abandoned]) { keys.authentication.fill(0); keys.unlock.fill(0); }
  backup.fill(0);
}
