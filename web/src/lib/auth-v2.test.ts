import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { authorizeDevice, authorizeSmsRelay, authorizeWeb, verifyV2Access } from "./auth-v2.server";
import { createSessionToken } from "./auth";

test("legacy access stays available and an explicit V2 credential fails closed", async () => {
  const original = { ...process.env };
  try {
    delete process.env.LIFE_AUTH_V2_PILOT;
    delete process.env.LIFE_AUTH_V2_POLICY;
    delete process.env.LIFE_AUTH_V2_LEGACY_UNTIL;
    delete process.env.LIFE_SMS_AUTH_POLICY;
    delete process.env.LIFE_AUTH_V2_DATABASE_URL;
    process.env.APP_PASSWORD = "fictional-web-password";
    process.env.MOBILE_SECRET = "fictional-native-secret";
    process.env.SMS_SECRET = "fictional-relay-secret";
    const legacy = await createSessionToken(process.env.APP_PASSWORD);
    const native = new Request("https://example.invalid/api/kotlin", { headers: { "x-mobile-secret": process.env.MOBILE_SECRET } });
    assert.equal(await authorizeDevice(native), "allowed");
    assert.equal(await authorizeWeb(legacy, "invalid"), "allowed");
    process.env.LIFE_AUTH_V2_PILOT = "1";
    assert.equal(await authorizeWeb(legacy, undefined), "denied");
    process.env.LIFE_AUTH_V2_LEGACY_UNTIL = new Date(Date.now() + 60_000).toISOString();
    assert.equal(await authorizeWeb(legacy, undefined), "allowed");
    assert.equal(await authorizeWeb(legacy, undefined, { v2Refresh: "expired" }), "denied");
    assert.equal(await authorizeWeb(legacy, "invalid"), "denied");
    const explicit = new Request(native, { headers: {
      ...Object.fromEntries(native.headers), authorization: `Bearer ${randomBytes(32).toString("base64url")}`,
    } });
    assert.equal(await authorizeDevice(explicit), "unavailable");
    explicit.headers.set("origin", "https://example.invalid");
    assert.equal(await authorizeDevice(explicit), "denied");
    delete process.env.APP_PASSWORD;
    assert.equal(await authorizeWeb(undefined, undefined), "unavailable");
    const relay = new Request("https://example.invalid/api", { headers: { "x-sms-secret": process.env.SMS_SECRET } });
    assert.equal(await authorizeSmsRelay(relay, null), "allowed");
    process.env.LIFE_AUTH_V2_POLICY = "required";
    assert.equal(await authorizeWeb(legacy, undefined), "denied");
    assert.equal(await authorizeDevice(native), "denied");
    assert.equal(await authorizeSmsRelay(relay, null), "allowed");
    process.env.LIFE_SMS_AUTH_POLICY = "required";
    assert.equal(await authorizeSmsRelay(relay, null), "denied");
    delete process.env.LIFE_AUTH_V2_POLICY;
    process.env.LIFE_AUTH_V2_LEGACY_UNTIL = "2000-01-01T00:00:00Z";
    assert.equal(await authorizeDevice(native), "denied");
  } finally {
    for (const name of ["LIFE_AUTH_V2_PILOT", "LIFE_AUTH_V2_POLICY", "LIFE_AUTH_V2_LEGACY_UNTIL",
      "LIFE_AUTH_V2_DATABASE_URL", "LIFE_SMS_AUTH_POLICY",
      "APP_PASSWORD", "MOBILE_SECRET", "SMS_SECRET"]) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  }
});

test("verifier enforces the deployment identity, caller role, expiry and durable revocation", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "life-pilot-auth-"));
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const password = randomBytes(24).toString("hex");
  const pg = new EmbeddedPostgres({ databaseDir: join(scratch, "db"), persistent: false, password,
    port: address.port, onLog() {}, onError() {} });
  const sql = postgres({ host: "127.0.0.1", port: address.port, user: "postgres", password, database: "postgres" });
  let verifier: ReturnType<typeof postgres> | undefined;
  let running = false;
  try {
    await pg.initialise();
    await pg.start();
    running = true;
    const [schema, issuer] = await Promise.all([
      readFile(new URL("../../../security-v2/staging/schema.sql", import.meta.url), "utf8"),
      readFile(new URL("../../../security-v2/production/authority.sql", import.meta.url), "utf8"),
    ]);
    await sql.begin(async tx => { await tx.unsafe(schema); await tx.unsafe(issuer); });
    await sql.unsafe(`create role fictional_verifier login password '${password}';
      grant usage on schema life_auth to fictional_verifier;
      grant execute on function life_auth.check_app_session(uuid,bytea,boolean) to fictional_verifier;
      grant execute on function life_auth.authorize_realtime_session(uuid,bytea,boolean) to fictional_verifier;
      grant execute on function life_auth.realtime_recipients(uuid) to fictional_verifier;
      grant execute on function life_auth.revoke_app_web_session(uuid,bytea,bytea) to fictional_verifier`);
    verifier = postgres({ host: "127.0.0.1", port: address.port, user: "fictional_verifier", password, database: "postgres" });
    const config = { authority: randomUUID(), sql: verifier };
    await sql`insert into life_auth.deployment(id) values (${config.authority})`;
    const device = randomUUID(), android = randomUUID();
    await sql`insert into life_auth.device(id,platform) values (${device},'web')`;
    await sql`insert into life_auth.owner(subject,label) values ('fictional-owner','Fictional')`;
    await sql`insert into life_auth.device(id,platform,subject,owner_expires_at)
      values (${android},'android','fictional-owner',clock_timestamp() + interval '1 day')`;
    const webToken = randomBytes(32).toString("base64url"), androidToken = randomBytes(32).toString("base64url");
    for (const [id, value] of [[device, webToken], [android, androidToken]]) {
      await sql`insert into life_auth.session (device,access_digest,refresh_digest,access_expires_at,refresh_expires_at)
        values (${id}, ${createHash("sha256").update(value).digest()}, ${randomBytes(32)},
          clock_timestamp() + interval '15 minutes', clock_timestamp() + interval '1 day')`;
    }
    assert.equal(await verifyV2Access(webToken, "web", config), "allowed");
    assert.equal(await verifyV2Access(webToken, "native", config), "denied");
    assert.equal(await verifyV2Access(androidToken, "native", config), "allowed");
    assert.equal(await verifyV2Access(webToken, "web", { ...config, authority: randomUUID() }), "unavailable");
    await assert.rejects(verifier`select * from life_auth.session`, { code: "42501" });
    await assert.rejects(verifier`select * from life_auth.realtime_disconnect`, { code: "42501" });
    const webDigest = createHash("sha256").update(webToken).digest();
    const [wrongRealtimeAudience] = await verifier`select * from life_auth.authorize_realtime_session(
      ${config.authority}, ${webDigest}, true)`;
    assert.equal(wrongRealtimeAudience.principal, null);
    const [realtimeIdentity] = await verifier`select * from life_auth.authorize_realtime_session(
      ${config.authority}, ${webDigest}, false)`;
    assert.equal(realtimeIdentity.principal, device);
    const [realtimeRecipient] = await verifier`select * from life_auth.realtime_recipients(${config.authority})`;
    assert.equal(realtimeRecipient.principal, device);
    const [revoked] = await verifier`select life_auth.revoke_app_web_session(
      ${config.authority}, ${createHash("sha256").update(androidToken).digest()}, null) as authority`;
    assert.equal(revoked.authority, true);
    assert.equal(await verifyV2Access(androidToken, "native", config), "allowed");
    await sql`update life_auth.session set access_expires_at=clock_timestamp() where device = ${device}`;
    assert.equal(await verifyV2Access(webToken, "web", config), "denied");
    await verifier`select life_auth.revoke_app_web_session(
      ${config.authority}, ${createHash("sha256").update(webToken).digest()}, null)`;
    const [deleted] = await sql`select not exists(select 1 from life_auth.session where device=${device}) as revoked`;
    assert.ok(deleted.revoked);
    const [recipientAfterLogout] = await verifier`select * from life_auth.realtime_recipients(${config.authority})`;
    assert.equal(recipientAfterLogout.principal, null);
    const [job] = await sql`select device from life_auth.realtime_disconnect where device=${device}`;
    assert.equal(job.device, device);
    await sql`delete from life_auth.owner where subject='fictional-owner'`;
    assert.equal(await verifyV2Access(androidToken, "native", config), "denied");
  } finally {
    await verifier?.end();
    await sql.end();
    if (running) await pg.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
