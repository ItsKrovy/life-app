import { appendSms, authorizeSmsDevice, checkVaultStore, deliverShadows, parseSmsShadow, vaultSchema } from "../shadow-store.ts";
import { openShadow, sealShadow, shadowDigest } from "../shadow.ts";
import { rehearseRestore } from "./restore.fixture.ts";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { ready, server } from "@serenity-kit/opaque";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { chromium } from "playwright";
import { AuthAuthority, installAccount } from "../authority/auth.ts";
import { authorityHandler } from "../authority/http.ts";
import { productionIdentity } from "../authority/profile.ts";
import { GoogleOwnerProof } from "../owner.ts";
import { startLogin, startRegistration } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey } from "../vault.ts";
import { exerciseVault } from "./portal-vault.fixture.ts";
import { portalAssets } from "./runtime.ts";
import { deliverRealtimeRevocation } from "./realtime-revocation.ts";

test("HTTPS issuer protects enrollment, device grants, refresh families, recovery and realm separation", { timeout: 90_000 }, async () => {
  await ready;
  const scratch = await mkdtemp(join(tmpdir(), "life-security-issuer-"));
  const pgReservation = netServer();
  await new Promise<void>(resolve => pgReservation.listen(0, "127.0.0.1", resolve));
  const address = pgReservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>(resolve => pgReservation.close(() => resolve()));
  const passwordDb = randomBytes(32).toString("base64url");
  const pg = new EmbeddedPostgres({ databaseDir: join(scratch, "data"), port: address.port, password: passwordDb,
    onError() {}, onLog() {}, persistent: false });
  const sql = postgres({ host: "127.0.0.1", port: address.port, database: "postgres", user: "postgres", password: passwordDb });
  let pgStarted = false;
  let browser;
  let service: ReturnType<typeof createServer> | undefined;
  try {
    await pg.initialise();
    await pg.start();
    pgStarted = true;
    const scripts = await Promise.all(["../staging/schema.sql", "./lifecycle.sql", "./authority.sql", "./machine.sql", "../authority/vault.sql"]
      .map(path => readFile(new URL(path, import.meta.url), "utf8")));
    const code = () => randomBytes(32).toString("base64url");
    const recovery = code(), bootstrap = code(), authority = randomUUID();
    await sql.begin(async tx => {
      for (const script of scripts) await tx.unsafe(script);
      await tx`insert into life_auth.deployment(id) values (${authority})`;
      await installAccount(tx, bootstrap, recovery);
    });
    const audience = "fixture.apps.googleusercontent.com";
    const google = new GoogleOwnerProof(audience, async (claim, aud) => ({
      ...JSON.parse(claim), aud, exp: Math.floor(Date.now() / 1000) + 180, iss: "https://accounts.google.com",
    }));
    const disabled = new AuthAuthority(sql, server.createSetup(), randomBytes(32), undefined, "production");
    assert.equal((await disabled.status()).vaultEnabled, undefined);
    await assert.rejects(disabled.readVault("web", code()), { status: 404 });
    const setup = server.createSetup(), stateKey = randomBytes(32);
    const auth = new AuthAuthority(sql, setup, stateKey, { audience, proof: google }, "production", true);
    const encrypted = new AuthAuthority(sql, setup, stateKey, { audience, proof: google }, "production", false, true);
    assert.equal((await encrypted.status()).encryptedOnly, true);
    await assert.rejects(encrypted.issueSmsMachine(code(), "fixture"), { status: 404 });
    const assets = await portalAssets();
    const key = join(scratch, "key.pem"), cert = join(scratch, "cert.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert],
    { stdio: "ignore" });
    // Only this ephemeral Chromium context trusts the fixture HTTPS endpoint.
    service = createServer({ key: await readFile(key), cert: await readFile(cert) });
    await new Promise<void>(resolve => service!.listen(0, "127.0.0.1", resolve));
    const listener = service.address();
    assert.ok(listener && typeof listener !== "string");
    const origin = `https://localhost:${listener.port}`;
    service.on("request", authorityHandler(auth, [origin], assets, true));
    browser = await chromium.launch();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const web = (action: string, body?: object) => context.request.fetch(origin + "/api/web/" + action,
      body ? { method: "POST", data: body, headers: { Origin: origin } } : {});
    const native = (platform: "android" | "tauri" | "windows", action: string, data?: object, access?: string) =>
      context.request.fetch(origin + "/api/" + platform + "/" + action, {
        ...(data && { method: "POST", data }),
        ...(access && { headers: { Authorization: "Bearer " + access } }),
      });
    const expect = async (request: ReturnType<typeof web>, status: number) => {
      const response = await request;
      assert.equal(response.status(), status);
      return response.json();
    };
    await expect(web("register/start", { bootstrap: code(), request: code() }), 401);
    const password = "Generated test password 柑", secret = generateSecretKey();
    const { salt } = await expect(web("status"), 200);
    const input = (value: string, secretKey = secret) => deriveAccountKeys(value, secretKey, decodeBase64Url(salt));
    const keys = await input(password);
    const challenge = await startRegistration(keys.authentication, productionIdentity);
    const pending = await expect(web("register/start", { bootstrap, request: challenge.registrationRequest }), 200);
    const record = challenge.finish(pending.response);
    await expect(web("register/finish", { challenge: pending.challenge, record }), 200);
    await expect(web("register/finish", { challenge: pending.challenge, record }), 401);
    await expect(web("register/start", { bootstrap, request: challenge.registrationRequest }), 401);

    async function begin(platform: "web" | "windows" | "android" | "tauri", authentication = keys.authentication) {
      const attempt = await startLogin(authentication, productionIdentity);
      const request = { request: attempt.startLoginRequest };
      const data = await expect(platform === "web" ? web("login/start", request) : native(platform, "login/start", request), 200);
      return { challenge: data.challenge, proof: attempt.finish(data.response) };
    }
    await expect(web("devices"), 401);
    await expect(web("vault"), 401);
    await expect(native("windows", "vault"), 401);
    await expect(native("windows", "devices"), 404);
    await page.clock.install();
    await page.goto(origin + "/portal");
    page.setDefaultTimeout(5_000);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await page.setViewportSize({ width: 360, height: 760 });
    await page.locator("#login").waitFor();
    assert.ok(await fits());
    await page.locator("#show-recovery").click();
    await page.locator("#make-recovery").click();
    await page.locator("#cancel").click();
    assert.equal(await page.locator("#next-recovery").textContent(), "");
    await page.locator('#login input[name="password"]').fill(password);
    await page.locator('#login input[name="key"]').fill(secret);
    await page.locator("#submit").click();
    await page.locator("#devices .current").waitFor();
    assert.equal(await page.locator("#active-count").textContent(), "1");
    assert.equal(await page.locator("#devices button").count(), 0);
    assert.ok(await fits());
    await page.locator("#add").click();
    await page.locator("#device-approval select").selectOption("windows");
    await page.locator("#device-approval .primary").click();
    await page.locator("#device-code:not(:empty)").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#approval").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector("#device-code")?.textContent);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator('[aria-controls="machine-panel"]').click();
    await page.locator("#machines li").waitFor();
    await page.locator('#machine input[name="label"]').fill("Fixture relay");
    await page.locator("#machine .primary").click();
    await page.locator("#machine-code:not(:empty)").waitFor();
    await page.locator("#machines .remove").click();
    await page.locator("#proceed").click();
    await page.locator("#status").filter({ hasText: "Эрхийг цуцаллаа" }).waitFor();
    assert.equal(await page.locator("#machines .remove").count(), 0);
    assert.equal(await page.locator("#machine-code").textContent(), "");
    await page.locator('[aria-controls="device-panel"]').click();
    const roster = async () => await expect(web("devices"), 200) as {
      id: string; state: string; current: boolean; trusted: boolean; access_until: string | null;
    }[];
    assert.ok((await context.cookies()).every(cookie => cookie.name.startsWith("__Host-life-v2-")
      && cookie.secure && cookie.httpOnly && cookie.sameSite === "Strict"));
    assert.equal((await context.request.post(origin + "/api/web/session/logout", {
      headers: { Origin: "https://example.invalid" }, data: {},
    })).status(), 403);
    const machine = await expect(web("machine/issue", { label: "Synthetic SMS relay" }), 200);
    const [machineRecord] = await expect(web("machines"), 200);
    const verifyMachine = async (token: string) => {
      const digest = createHash("sha256").update(token).digest();
      const [row] = await sql`select * from life_auth.check_sms_machine(${authority}, ${digest})`;
      return row.accepted;
    };
    assert.equal(await verifyMachine(code()), false);
    assert.equal(await verifyMachine(machine.credential), true);
    await expect(web("machine/revoke", { id: machineRecord.id }), 200);
    assert.equal(await verifyMachine(machine.credential), false);

    const approve = async (platform: string) => (await expect(web("device/approve", { platform }), 200)).deviceGrant;
    await expect(native("windows", "login/finish", await begin("windows")), 401);
    const tauriProof = await begin("tauri");
    const tauriGrant = await approve("tauri");
    const tauri = await expect(native("tauri", "login/finish", { ...tauriProof, deviceGrant: tauriGrant }), 200);
    await expect(native("tauri", "login/finish", { ...tauriProof, deviceGrant: tauriGrant }), 401);
    await expect(native("windows", "me", undefined, tauri.access), 401);
    await expect(native("tauri", "me", undefined, tauri.access), 200);
    const realtimePrincipal = async (access: string, realm = authority, nativeClient = true) => {
      const digest = createHash("sha256").update(access).digest();
      const [row] = await sql`select * from life_auth.authorize_realtime_session(${realm}, ${digest}, ${nativeClient})`;
      return row.principal as string | null;
    };
    assert.equal(await realtimePrincipal(tauri.access, randomUUID()), null);
    assert.equal(await realtimePrincipal(tauri.access, authority, false), null);
    const tauriPrincipal = await realtimePrincipal(tauri.access);
    assert.ok(tauriPrincipal);
    const realtimeRecipients = async () => (await sql`select principal from life_auth.realtime_recipients(${authority})`)
      .flatMap(row => row.principal ? [row.principal] : []);
    assert.deepEqual(await realtimeRecipients(), [tauriPrincipal]);
    const renewed = await expect(native("tauri", "session/refresh", { refresh: tauri.refresh }), 200);
    await expect(native("tauri", "me", undefined, tauri.access), 401);
    assert.equal(await realtimePrincipal(renewed.access), tauriPrincipal);
    await expect(native("tauri", "session/refresh", { refresh: tauri.refresh }), 401);
    await expect(native("tauri", "me", undefined, renewed.access), 401);
    assert.equal(await realtimePrincipal(renewed.access), null);
    assert.deepEqual(await realtimeRecipients(), []);
    const failed: string[] = [];
    assert.equal(await deliverRealtimeRevocation(sql, async device => {
      failed.push(device);
      throw new Error("provider unavailable");
    }), true);
    assert.deepEqual(failed, [tauriPrincipal]);
    const [pendingDisconnect] = await sql`select attempts from life_auth.realtime_disconnect where device = ${tauriPrincipal}`;
    assert.equal(pendingDisconnect.attempts, 1);
    await sql`update life_auth.realtime_disconnect set retry_at = clock_timestamp() where device = ${tauriPrincipal}`;
    const disconnected: string[] = [];
    assert.equal(await deliverRealtimeRevocation(sql, async device => { disconnected.push(device); }), true);
    assert.deepEqual(disconnected, [tauriPrincipal]);
    assert.equal(await deliverRealtimeRevocation(sql, async () => assert.fail("duplicate disconnection")), false);

    async function googleProof(subject: string, pairingCode?: string, status = 200) {
      const { nonce } = await expect(native("android", "google/start", pairingCode ? { pairingCode } : {}), 200);
      const email = subject + "@example.invalid";
      return expect(native("android", "google/finish", { nonce, idToken: JSON.stringify({
        sub: subject, nonce, email, email_verified: true,
      }) }), status);
    }
    const pair = async (subject: string) => (await expect(web("owner/pair", { email: subject + "@example.invalid", label: subject }), 200)).pairingCode;
    const googleGrant = (await googleProof("owner-a", await pair("owner-a"))).grant;
    let android = await expect(native("android", "login/finish", {
      ...await begin("android"), deviceGrant: await approve("android"), grant: googleGrant,
    }), 200);
    await googleProof("owner-b", await pair("owner-b"));
    await googleProof("owner-c", await pair("owner-c"));
    await googleProof("owner-four", await pair("owner-four"), 403);
    await sql`update life_auth.device set owner_expires_at = clock_timestamp() where subject = 'owner-a'`;
    const beforeMigration = await roster();
    assert.equal(beforeMigration.find(row => row.id === tauriPrincipal)?.state, "expired");
    assert.equal(beforeMigration.find(row => !row.current && row.id !== tauriPrincipal)?.state, "verify");
    const needsOwner = await expect(native("android", "session/refresh", { refresh: android.refresh }), 403);
    assert.equal(needsOwner.error, "google_reverification_required");
    const oldRefresh = android.refresh;
    await expect(native("android", "google/renew", { refresh: android.refresh, grant: (await googleProof("owner-b")).grant }), 401);
    android = await expect(native("android", "google/renew", {
      refresh: android.refresh, grant: (await googleProof("owner-a")).grant,
    }), 200);
    const androidPrincipal = await realtimePrincipal(android.access);
    assert.ok(androidPrincipal);
    function deviceKey(platform: "android" | "windows" | "tauri") {
      const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const wire = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
      const signed = (challenge: string, action = "resume") => ({ challenge,
        signature: sign("sha256", Buffer.from(`device-key:${platform}:${action}:${challenge}`), privateKey).toString("base64url") });
      const start = (action = "resume", status = 200) => expect(native(platform, `device/${action}/start`, { publicKey: wire }), status);
      const finish = (body: ReturnType<typeof signed>, action = "resume", status = 200) =>
        expect(native(platform, `device/${action}/finish`, body), status);
      const trust = (refresh: string, status = 200) => expect(native(platform, "device/trust", {
        refresh, publicKey: wire, signature: signed(refresh, "trust").signature,
      }), status);
      return { wire, start, finish, trust, signed };
    }
    // Start with the pre-upgrade database and two installed clients. The issuer's
    // ordinary status route is healthy even when signed renewal cannot work.
    const windowsLogin = async () => expect(native("windows", "login/finish", {
      ...await begin("windows"), deviceGrant: await approve("windows"),
    }), 200);
    const windows = await windowsLogin();
    const permitsSms = (access: string) => authorizeSmsDevice(origin, "Bearer " + access, async (url, init) => {
      assert.equal(url, origin + "/api/android/me");
      assert.equal(init.redirect, "error");
      const response = await context.request.get(url, { headers: init.headers as Record<string, string>, maxRedirects: 0 });
      return { ok: response.ok(), json: () => response.json() };
    });
    assert.equal(await permitsSms(windows.access), false);
    assert.equal(await permitsSms(code()), false);
    assert.equal(await permitsSms(android.access), true);
    await sql.unsafe("CREATE DATABASE life_vault_fixture");
    const data = postgres({ host: "127.0.0.1", port: address.port, database: "life_vault_fixture", user: "postgres", password: passwordDb });
    const smsKey = new Uint8Array(randomBytes(32));
    try {
      await data.unsafe(vaultSchema(authority));
      await checkVaultStore(data, authority);
      await assert.rejects(checkVaultStore(data, randomUUID()));
      await assert.rejects(checkVaultStore(sql, authority));
      const sms = { message: "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26.",
        timestamp: "2026-01-02T00:00:00Z", date: "2026-01-02", credited: true, amountMinor: 123401, balanceMinor: 321504 };
      const account = randomUUID(), operationId = randomUUID();
      const scope = { kind: "sms", recordId: "inbox", keyEpoch: 1 } as const;
      const bytes = new TextEncoder().encode(JSON.stringify(sms));
      const entry = await sealShadow(smsKey, account, { ...scope, operationId, revision: 1, previous: null }, bytes);
      assert.throws(() => parseSmsShadow(sms));
      assert.throws(() => parseSmsShadow({ ...entry, ...sms }));
      const receipt = { operationId, digest: await shadowDigest(entry) };
      for (let attempt = 0; attempt < 2; attempt++) assert.deepEqual(await appendSms(data, entry, true), receipt);
      const rows = await data`select * from life_shadow_sms_v1`;
      assert.equal(rows.length, 1);
      assert.doesNotMatch(JSON.stringify(rows), /TDB:|3,215|balanceMinor/);
      assert.deepEqual(await openShadow(smsKey, account, scope, rows[0].envelope), bytes);
      await deliverShadows(data, async () => false, 1);
      const delivered: string[] = [];
      await deliverShadows(data, async id => { delivered.push(id); return true; }, 1);
      assert.deepEqual(delivered, [operationId]);
      await deliverShadows(data, async () => assert.fail("Already delivered"), 1);
      await data.unsafe("CREATE TABLE documents (pathname text)");
      await assert.rejects(checkVaultStore(data, authority));
    } finally { smsKey.fill(0); await data.end(); }
    const windowsPrincipal = (await expect(native("windows", "me", undefined, windows.access), 200)).device;
    const phone = deviceKey("android");
    const pc = deviceKey("windows");
    const reinstall = deviceKey("android");
    await expect(native("android", "status"), 200);
    assert.equal((await phone.start("resume", 503)).error, "authority_unavailable");
    const checkDeployment = () => promisify(execFile)(process.execPath,
      ["production/check-device-trust.mjs", origin], { env: { NODE_EXTRA_CA_CERTS: cert } });
    await assert.rejects(checkDeployment(), /device renewal unavailable/);
    // Match the previous production definition, including PostgreSQL's
    // generated constraint name, before applying the forward migration.
    await sql`alter table life_auth.device add column if not exists trusted_key text unique
      check (trusted_key is null or platform in ('android', 'windows'))`;
    const migration = await readFile(new URL("./trusted-device.sql", import.meta.url), "utf8");
    await sql.unsafe(migration);
    await checkDeployment();
    for (const client of [phone, pc]) {
      assert.equal((await client.start("resume", 404)).error, "device_not_trusted");
    }
    await sql`update life_auth.device set owner_expires_at = clock_timestamp() where id = ${androidPrincipal}`;
    assert.equal(await permitsSms(android.access), false);
    await phone.trust(android.refresh);
    await pc.trust(windows.refresh);
    // Repeating the migration must preserve both keys and device identities.
    await sql.unsafe(migration);
    await expect(native("android", "session/refresh", { refresh: android.refresh }), 401);
    await expect(native("android", "session/refresh", { refresh: oldRefresh }), 401);
    await expect(native("windows", "device/resume/start", { publicKey: phone.wire }), 404);
    await sql`update life_auth.session set access_expires_at = clock_timestamp() - interval '8 weeks',
      refresh_expires_at = clock_timestamp() - interval '7 weeks',
      authenticated_at = clock_timestamp() - interval '8 weeks' where device = ${androidPrincipal}`;
    await expect(native("android", "me", undefined, android.access), 401);
    const { challenge: savedChallenge } = await phone.start();
    await phone.finish(reinstall.signed(savedChallenge), "resume", 401);
    const { challenge: abandonedChallenge } = await phone.start();
    await phone.finish(phone.signed(abandonedChallenge)); // Simulates an access response lost at process death.
    await phone.finish(phone.signed(abandonedChallenge), "resume", 401);
    const { access: resumedAccess } = await phone.finish(phone.signed((await phone.start()).challenge));
    assert.equal((await expect(native("android", "me", undefined, resumedAccess), 200)).device, androidPrincipal);
    const [appSession] = await sql`select accepted from life_auth.check_app_session(${authority},
      ${createHash("sha256").update(resumedAccess).digest()}, true)`;
    assert.equal(appSession.accepted, true);
    assert.equal(await realtimePrincipal(resumedAccess), androidPrincipal);
    const pendingPhone = phone.signed((await phone.start()).challenge);
    const staleGoogleGrant = (await googleProof("owner-a")).grant;
    await expect(web("owner/revoke", { subject: "owner-a" }), 200);
    assert.equal(await realtimePrincipal(resumedAccess), null);
    assert.equal(await permitsSms(resumedAccess), false);
    await phone.finish(pendingPhone, "resume", 404);
    await phone.start("resume", 404);
    assert.equal(await deliverRealtimeRevocation(sql, async device => { assert.equal(device, androidPrincipal); }), true);
    await expect(native("android", "me", undefined, android.access), 401);
    await expect(native("android", "session/refresh", { refresh: android.refresh }), 401);
    await googleProof("owner-a", undefined, 403);
    await googleProof("owner-a", await pair("owner-a"));
    await expect(native("android", "login/finish", {
      ...await begin("android"), deviceGrant: await approve("android"), grant: staleGoogleGrant,
    }), 401);

    const expiredWindows = await windowsLogin();
    const { device: expiredId } = await expect(native("windows", "me", undefined, expiredWindows.access), 200);
    await sql`update life_auth.session set access_expires_at = clock_timestamp() - interval '2 days',
      refresh_expires_at = clock_timestamp() - interval '1 day' where device = ${expiredId}`;
    await pc.trust(expiredWindows.refresh, 401);
    await sql`update life_auth.session set access_expires_at = clock_timestamp() - interval '8 days',
      refresh_expires_at = clock_timestamp() - interval '1 day' where device = ${windowsPrincipal}`;
    const beforeResume = await roster();
    assert.equal(beforeResume.find(row => row.id === expiredId)?.state, "expired");
    const sleeping = beforeResume.find(row => row.id === windowsPrincipal);
    assert.ok(sleeping?.trusted && sleeping.state === "idle" && sleeping.access_until === null);
    const { access: resumedWindows } = await pc.finish(pc.signed((await pc.start()).challenge));
    assert.equal((await expect(native("windows", "me", undefined, resumedWindows), 200)).device, windowsPrincipal);
    const { challenge: forget } = await pc.start("forget");
    await pc.finish(pc.signed(forget), "forget", 401);
    await pc.finish(pc.signed((await pc.start("forget")).challenge, "forget"), "forget");
    await expect(native("windows", "me", undefined, resumedWindows), 401);
    const spareDevice = await windowsLogin();
    await pc.trust(spareDevice.refresh);
    // A second trusted installation is disabled from the actual portal with
    // a surviving control client and a signed renewal already in flight.
    const other = await windowsLogin();
    const otherKey = deviceKey("windows");
    await otherKey.trust(other.refresh);
    const otherId = await realtimePrincipal(other.access);
    assert.ok(otherId);
    const snapshot = await roster();
    const target = snapshot.find(row => row.id === otherId);
    assert.ok(target?.trusted && target.state === "active" && target.access_until);
    assert.deepEqual(Object.keys(target).sort(), [
      "access_until", "current", "enrolled_at", "id", "manage_until", "platform", "server_time", "state", "trusted",
    ]);
    const attempt = otherKey.signed((await otherKey.start()).challenge);
    await sql`update life_auth.session set authenticated_at = clock_timestamp() - interval '6 minutes'
      where device = ${snapshot.find(row => row.current)!.id}`;
    await page.locator("#refresh").click();
    await page.locator("#restricted").waitFor();
    assert.equal(await page.locator("#active-count").textContent(), "3");
    assert.equal(await page.locator("#expired-devices li").count(), 2);
    await expect(web("device/revoke", { device: otherId }), 403);
    await page.locator("#reauth").click();
    await page.locator("#password").fill(password);
    await page.locator("#secret").fill(secret);
    await page.locator("#submit").click();
    const targetRow = page.locator("#devices li").filter({ hasText: otherId.slice(0, 8).toUpperCase() });
    await targetRow.locator("button").click();
    assert.ok(await fits());
    await page.locator("#confirm .dismiss").click();
    await expect(native("windows", "me", undefined, other.access), 200);
    await targetRow.locator("button").click();
    await page.locator("#proceed").click();
    await page.locator("#status").filter({ hasText: "Эрхийг цуцаллаа" }).waitFor();
    assert.equal(await targetRow.count(), 0);
    assert.equal(await page.locator("#active-count").textContent(), "2");
    assert.equal(await page.locator("#trusted-count").textContent(), "1");
    assert.equal(await realtimePrincipal(other.access), null);
    await otherKey.finish(attempt, "resume", 404);
    await otherKey.start("resume", 404);
    await expect(native("windows", "me", undefined, other.access), 401);
    await expect(native("windows", "me", undefined, spareDevice.access), 200);
    assert.equal(await deliverRealtimeRevocation(sql, async device => { assert.equal(device, otherId); }), true);
    await page.clock.fastForward(16 * 60_000);
    await page.locator("#updated").filter({ hasText: "Жагсаалтыг шинэчилнэ үү" }).waitFor();
    await page.locator("#restricted").waitFor();
    const next = await input(password + " changed");
    const replacement = await startRegistration(next.authentication, productionIdentity);
    const staleLogin = await begin("web");
    const change = await expect(web("credential/start", { ...await begin("web"), request: replacement.registrationRequest }), 200);
    await expect(web("credential/finish", { challenge: change.challenge, record: replacement.finish(change.response) }), 200);
    await expect(web("login/finish", staleLogin), 401);
    await expect(native("windows", "me", undefined, spareDevice.access), 401);
    await pc.start("resume", 404);
    await expect(web("login/finish", await begin("web", next.authentication)), 200);

    const recoveredKey = generateSecretKey();
    const recovered = await input("Separate recovery password", recoveredKey);
    const recoveryAttempt = await startRegistration(recovered.authentication, productionIdentity);
    const recoveryCode = code();
    const reset = await expect(web("credential/start", { recovery, request: recoveryAttempt.registrationRequest }), 200);
    await expect(web("credential/finish", {
      challenge: reset.challenge, record: recoveryAttempt.finish(reset.response), nextRecovery: recoveryCode,
    }), 200);
    await expect(web("credential/start", { recovery, request: recoveryAttempt.registrationRequest }), 401);
    await expect(web("login/finish", await begin("web", recovered.authentication)), 200);
    await sql`delete from life_auth.rate_limit`;
    const startReset = async () => {
      const attempt = await startRegistration(recovered.authentication, productionIdentity);
      const pending = await expect(web("credential/start", { recovery: recoveryCode, request: attempt.registrationRequest }), 200);
      return { challenge: pending.challenge, record: attempt.finish(pending.response), nextRecovery: code() };
    };
    const beforeSetup = await startReset();
    const restored = await exerciseVault(page, "Separate recovery password", recoveredKey, recoveryCode, async vault => {
      // Account recovery started before setup must not discard the newly created vault.
      await expect(web("credential/finish", beforeSetup), 401);
      // The account recovery code alone cannot replace a vault-bound credential.
      await expect(web("credential/finish", {
        ...await startReset(), wrappedKey: vault.wrappedKey, verifier: code(), approval: code(),
      }), 401);
    });
    const finalKeys = await input(restored.password, restored.secret);
    const saved = await expect(web("vault"), 200);
    assert.equal(saved.vault.revision, 3);
    assert.deepEqual(Object.keys(saved.vault).sort(), ["accountId", "recoveryWrappedKey", "revision", "wrappedKey"]);
    for (const platform of ["windows", "android", "tauri"] as const) {
      const { access } = await expect(native(platform, "login/finish", {
        ...await begin(platform, finalKeys.authentication), deviceGrant: await approve(platform),
        ...(platform === "android" && { grant: (await googleProof("owner-b")).grant }),
      }), 200);
      const received = await expect(native(platform, "vault", undefined, access), 200);
      assert.ok(JSON.stringify(received) === JSON.stringify(saved));
      await expect(native(platform === "windows" ? "tauri" : "windows", "vault", undefined, access), 401);
      const { device } = await expect(native(platform, "me", undefined, access), 200);
      await expect(web("device/revoke", { device }), 200);
      await expect(native(platform, "vault", undefined, access), 401);
    }
    // A session alone cannot create/replace a vault, even with valid envelopes.
    const create = { ...saved.vault, verifier: code() };
    await expect(web("vault/create", { ...create, challenge: code(), proof: code() }), 401);
    await expect(web("vault/create", { ...create, ...await begin("web", finalKeys.authentication) }), 409);
    for (const forged of [false, true]) {
      const attempt = await startRegistration(finalKeys.authentication, productionIdentity);
      const pending = await expect(web("credential/start", {
        ...await begin("web", finalKeys.authentication), request: attempt.registrationRequest,
      }), 200);
      assert.ok(!("verifier" in pending.vault));
      await expect(web("credential/finish", {
        challenge: pending.challenge, record: attempt.finish(pending.response),
        ...(forged && { wrappedKey: saved.vault.wrappedKey, verifier: code(), approval: code() }),
      }), forged ? 401 : 409);
      assert.ok(JSON.stringify(await expect(web("vault"), 200)) === JSON.stringify(saved));
    }
    // A Tauri grant can migrate in place, even if the trust response was
    // lost. Neither a former bearer grant nor a pending proof survives revocation.
    await sql`delete from life_auth.rate_limit`;
    const tauriDevice = deviceKey("tauri");
    const desktop = await expect(native("tauri", "login/finish", {
      ...await begin("tauri", finalKeys.authentication), deviceGrant: await approve("tauri"),
    }), 200);
    const desktopId = (await expect(native("tauri", "me", undefined, desktop.access), 200)).device;
    await tauriDevice.trust(desktop.refresh);
    await expect(native("tauri", "session/refresh", { refresh: desktop.refresh }), 401);
    const age = async (id: string) => {
      await sql`update life_auth.session set authenticated_at = clock_timestamp() - interval '9 weeks',
        access_expires_at = clock_timestamp() - interval '9 weeks', refresh_expires_at = clock_timestamp() - interval '8 weeks'
        where device = ${id}`;
    };
    await age(desktopId);
    const desktopRenewal = await tauriDevice.finish(tauriDevice.signed((await tauriDevice.start()).challenge));
    assert.equal((await expect(native("tauri", "me", undefined, desktopRenewal.access), 200)).device, desktopId);
    const pendingDesktop = tauriDevice.signed((await tauriDevice.start()).challenge);
    await expect(web("device/revoke", { device: desktopId }), 200);
    await tauriDevice.finish(pendingDesktop, "resume", 404);
    await tauriDevice.start("resume", 404);

    // Exercise WebCrypto's fixed-width signatures and the real HTTPS cookie jar.
    const browserKey = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const publicKey = Buffer.from(await crypto.subtle.exportKey("spki", browserKey.publicKey)).toString("base64url");
    const webProof = async (action: string, challenge: string) => ({ challenge, signature: Buffer.from(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, browserKey.privateKey,
        Buffer.from(`device-key:web:${action}:${challenge}`))).toString("base64url") });
    const loginBrowser = async () => {
      const login = await begin("web", finalKeys.authentication);
      await expect(web("login/finish", { ...login, publicKey, ...await webProof("resume", login.challenge) }), 401);
      const signedLogin = { ...login, publicKey, ...await webProof("login", login.challenge) };
      assert.deepEqual(await expect(web("login/finish", signedLogin), 200), { ok: true });
      await expect(web("login/finish", signedLogin), 401);
      const cookies = await context.cookies();
      assert.ok(cookies.length === 1 && cookies[0].name === "__Host-life-v2-access" && cookies[0].httpOnly
        && cookies[0].secure && cookies[0].sameSite === "Strict");
      return (await expect(web("me"), 200)).device;
    };
    assert.equal((await expect(web("status"), 200)).browserDevice, true);
    await expect(web("device/trust", { publicKey }), 404);
    const webId = await loginBrowser();
    assert.ok((await roster()).find(row => row.id === webId)?.trusted);
    await age(webId);
    await context.clearCookies();
    await expect(web("session/refresh", {}), 401);
    const browserStart = async (action = "resume") => (await expect(web(`device/${action}/start`, { publicKey }), 200)).challenge;
    const failedWeb = await browserStart();
    await expect(web("device/resume/finish", await webProof("forget", failedWeb)), 401);
    await expect(web("device/resume/finish", await webProof("resume", failedWeb)), 401);
    const resume = await webProof("resume", await browserStart());
    assert.deepEqual(await expect(web("device/resume/finish", resume), 200), { ok: true });
    await expect(web("device/resume/finish", resume), 401);
    assert.equal((await expect(web("me"), 200)).device, webId);
    assert.equal((await context.cookies()).length, 1);
    await expect(web("device/approve", { platform: "tauri" }), 403);
    assert.equal(await loginBrowser(), webId);
    await approve("tauri");
    const inFlight = await webProof("resume", await browserStart());
    await context.clearCookies();
    await expect(web("device/forget/finish", await webProof("forget", await browserStart("forget"))), 200);
    await expect(web("device/resume/finish", inFlight), 404);
    await expect(web("device/resume/start", { publicKey }), 404);
    await expect(web("me"), 401);
    await loginBrowser();
    await pg.createDatabase("clean_restore");
    const clean = postgres({ host: "127.0.0.1", port: address.port, database: "clean_restore", user: "postgres", password: passwordDb });
    try {
      await rehearseRestore(sql, clean, scripts, setup, stateKey, restored.accountRecovery, restored.vaultRecovery, finalKeys.unlock);
    } finally { await clean.end(); }
    finalKeys.authentication.fill(0);
    finalKeys.unlock.fill(0);
    await expect(web("session/logout", {}), 200);
    await expect(web("me"), 401);
  } finally {
    await browser?.close();
    if (service) await new Promise<void>(resolve => service!.close(() => resolve()));
    await sql.end();
    if (pgStarted) await pg.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
