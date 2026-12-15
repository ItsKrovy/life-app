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
import { portalAssets } from "./runtime.ts";
import { deliverRealtimeRevocation } from "./realtime-revocation.ts";

test("HTTPS issuer protects enrollment, device grants, refresh families, recovery and realm separation", { timeout: 45_000 }, async () => {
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
    const scripts = await Promise.all(["../staging/schema.sql", "./lifecycle.sql", "./authority.sql", "./machine.sql"]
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
    const auth = new AuthAuthority(sql, server.createSetup(), randomBytes(32), { audience, proof: google }, "production");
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
    await page.goto(origin + "/portal");
    await page.locator('#login input[name="password"]').fill(password);
    await page.locator('#login input[name="key"]').fill(secret);
    await page.locator("#submit").click();
    await page.locator("#account").waitFor({ state: "visible" });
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
    const needsOwner = await expect(native("android", "session/refresh", { refresh: android.refresh }), 403);
    assert.equal(needsOwner.error, "google_reverification_required");
    const oldRefresh = android.refresh;
    await expect(native("android", "google/renew", { refresh: android.refresh, grant: (await googleProof("owner-b")).grant }), 401);
    android = await expect(native("android", "google/renew", {
      refresh: android.refresh, grant: (await googleProof("owner-a")).grant,
    }), 200);
    const androidPrincipal = await realtimePrincipal(android.access);
    assert.ok(androidPrincipal);
    function deviceKey(platform: "android" | "windows") {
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
    const windowsPrincipal = (await expect(native("windows", "me", undefined, windows.access), 200)).device;
    const phone = deviceKey("android");
    const pc = deviceKey("windows");
    const reinstall = deviceKey("android");
    await expect(native("android", "status"), 200);
    assert.equal((await phone.start("resume", 503)).error, "authority_unavailable");
    const checkDeployment = () => promisify(execFile)(process.execPath,
      ["production/check-device-trust.mjs", origin], { env: { NODE_EXTRA_CA_CERTS: cert } });
    await assert.rejects(checkDeployment(), /device renewal unavailable/);
    const migration = await readFile(new URL("./trusted-device.sql", import.meta.url), "utf8");
    await sql.unsafe(migration);
    await checkDeployment();
    for (const client of [phone, pc]) {
      assert.equal((await client.start("resume", 404)).error, "device_not_trusted");
    }
    await sql`update life_auth.device set owner_expires_at = clock_timestamp() where id = ${androidPrincipal}`;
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
    const { access: resumedWindows } = await pc.finish(pc.signed((await pc.start()).challenge));
    assert.equal((await expect(native("windows", "me", undefined, resumedWindows), 200)).device, windowsPrincipal);
    const { challenge: forget } = await pc.start("forget");
    await pc.finish(pc.signed(forget), "forget", 401);
    await pc.finish(pc.signed((await pc.start("forget")).challenge, "forget"), "forget");
    await expect(native("windows", "me", undefined, resumedWindows), 401);
    const spareDevice = await windowsLogin();
    await pc.trust(spareDevice.refresh);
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
    const reset = await expect(web("credential/start", { recovery, request: recoveryAttempt.registrationRequest }), 200);
    await expect(web("credential/finish", {
      challenge: reset.challenge, record: recoveryAttempt.finish(reset.response), nextRecovery: code(),
    }), 200);
    await expect(web("credential/start", { recovery, request: recoveryAttempt.registrationRequest }), 401);
    await expect(web("login/finish", await begin("web", recovered.authentication)), 200);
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
