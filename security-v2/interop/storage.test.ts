import { rehearseShadows } from "./shadow-store.fixture.ts";
import postgres from "postgres";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import {
  decodeBalance, deriveAccountKeys, encodeBalance, generateSecretKey, newCredentialSalt,
  newVaultKey, open, seal, unwrapVaultKey, wrapVaultKey,
} from "../vault.ts";

type Database = ReturnType<EmbeddedPostgres["getPgClient"]>;
const wrapContext = { purpose: "vault-key", accountId: "fictional", recordId: "default-vault", keyEpoch: 1, revision: 1 } as const;
const balanceContext = { purpose: "balance", accountId: "fictional", recordId: "spending", keyEpoch: 1, revision: 1 } as const;
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function snapshot(db: Database): Promise<{
  wraps: Array<{ key_epoch: number; credential_revision: number; kdf_profile: number; salt: string; envelope: string }>;
  balances: Array<{ key_epoch: number; revision: number; envelope: string }>;
}> {
  const { rows: wraps } = await db.query(`SELECT key_epoch, credential_revision, kdf_profile, encode(credential_salt, 'hex') AS salt, envelope
    FROM life_security_lab.vault_wraps ORDER BY account_id, key_epoch`);
  const { rows: balances } = await db.query(`SELECT key_epoch, revision, envelope
    FROM life_security_lab.fictional_balances ORDER BY account_id, revision`);
  return { wraps, balances };
}

test("isolated Postgres fixture rejects plaintext and reused IVs, and a verified restore decrypts", { timeout: 30_000 }, async () => {
  const schema = await readFile(new URL("../fictional-vault.sql", import.meta.url), "utf8");
  const tcp = createServer();
  await new Promise<void>(resolve => tcp.listen(0, "127.0.0.1", resolve));
  const address = tcp.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => tcp.close(error => error ? reject(error) : resolve()));
  const directory = await mkdtemp(join(tmpdir(), "life-security-fictional-"));
  const passwordDb = randomBytes(24).toString("hex");
  const pg = new EmbeddedPostgres({
    databaseDir: join(directory, "db"), port: address.port, persistent: false,
    password: passwordDb, onLog() {}, onError() {},
  });
  let source: Database | undefined;
  let restored: Database | undefined;
  let started = false;
  try {
    await pg.initialise();
    await pg.start();
    started = true;
    await Promise.all([pg.createDatabase("fictional_source"), pg.createDatabase("fictional_restore")]);
    source = pg.getPgClient("fictional_source", "127.0.0.1");
    restored = pg.getPgClient("fictional_restore", "127.0.0.1");
    await Promise.all([source.connect(), restored.connect()]);
    await Promise.all([source.query(schema), restored.query(schema)]);
    const password = "fictional database recovery passphrase";
    const secret = generateSecretKey();
    const salt = newCredentialSalt();
    const keys = await deriveAccountKeys(password, secret, salt);
    const vaultKey = newVaultKey();
    const wrapper = await wrapVaultKey(keys.unlock, wrapContext, vaultKey);
    const balance = -784585462749118n;
    const ciphertext = await seal(vaultKey, balanceContext, encodeBalance(balance));
    const writeWrap = `INSERT INTO life_security_lab.vault_wraps VALUES ('fictional', $1, $2, $3, $4, $5)`;
    const writeBalance = `INSERT INTO life_security_lab.fictional_balances (account_id, key_epoch, revision, envelope)
      VALUES ('fictional', $1, $2, $3)`;
    await source.query(writeWrap, [1, 1, 1, Buffer.from(salt), wrapper]);
    await assert.rejects(source.query(writeBalance, [1, 1, balance.toString()]), { code: "23514" });
    await source.query(writeBalance, [1, 1, ciphertext]);
    await assert.rejects(source.query(writeBalance, [1, 2, ciphertext]), { code: "23505" });

    const bytes = Buffer.from(JSON.stringify(await snapshot(source)));
    for (const forbidden of [password, secret, balance.toString(), Buffer.from(vaultKey).toString("base64url")]) {
      assert.ok(!bytes.includes(forbidden));
    }
    const path = join(directory, "fictional-backup.json");
    const checksum = digest(bytes);
    await writeFile(path, bytes, { mode: 0o600 });
    const file = await readFile(path);
    assert.equal(digest(file), checksum);
    const backup: Awaited<ReturnType<typeof snapshot>> = JSON.parse(file.toString());
    await restored.query("BEGIN");
    for (const row of backup.wraps) {
      await restored.query(writeWrap, [row.key_epoch, row.credential_revision, row.kdf_profile, Buffer.from(row.salt, "hex"), row.envelope]);
    }
    for (const row of backup.balances) {
      await restored.query(writeBalance, [row.key_epoch, row.revision, row.envelope]);
    }
    await restored.query("COMMIT");
    const recovered = await snapshot(restored);
    assert.equal(digest(Buffer.from(JSON.stringify(recovered))), checksum);
    const fresh = await deriveAccountKeys(password, secret, Uint8Array.from(Buffer.from(recovered.wraps[0].salt, "hex")));
    const key = await unwrapVaultKey(fresh.unlock, wrapContext, recovered.wraps[0].envelope);
    assert.equal(decodeBalance(await open(key, balanceContext, recovered.balances[0].envelope)), balance);
    const connect = (database: string) => postgres({ host: "127.0.0.1", port: address.port,
      database, user: "postgres", password: passwordDb });
    const primary = connect("fictional_source"), replica = connect("fictional_restore");
    try { await rehearseShadows(primary, replica); }
    finally { await Promise.all([primary.end(), replica.end()]); }
  } finally {
    await Promise.allSettled([source?.end(), restored?.end()]);
    if (started) await pg.stop();
    await rm(directory, { recursive: true, force: true });
  }
});
