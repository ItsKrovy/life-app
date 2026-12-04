import assert from "node:assert/strict";
import { createServer as tcpServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { ready, server } from "@serenity-kit/opaque";
import { OAuth2Client } from "google-auth-library";
import EmbeddedPostgres from "embedded-postgres";
import postgres, { type Sql } from "postgres";
import { GoogleOwnerProof } from "../owner.ts";
import { startLogin } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey } from "../vault.ts";
import { installAccount, AuthAuthority } from "../authority/auth.ts";
import { stagingHandler } from "../authority/http.ts";
import { stagingIdentity } from "./profile.ts";

const audience = "fictional-google-client.apps.googleusercontent.com";
const issuer = "https://accounts.google.com";
const g = new OAuth2Client();
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const signer = publicKey.export({ type: "spki", format: "pem" }).toString();
const proof = new GoogleOwnerProof(audience, async (token, expected) =>
  (await g.verifySignedJwtWithCertsAsync(token, { fixture: signer }, expected, [issuer])).getPayload());

function assertion(subject: string, email: string, nonce: string) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = encode({ alg: "RS256", kid: "fixture" }) + "." + encode({
    sub: subject, iss: issuer, aud: audience, email, email_verified: true, nonce, iat: now - 30, exp: now + 120,
  });
  return payload + "." + sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url");
}

function portOf(server: ReturnType<typeof tcpServer>) {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test requires a local port");
  return address.port;
}

test("staging web, durable sessions, replay, and revocation of a fourth Google owner", { timeout: 45_000 }, async () => {
  await ready;
  const stateKey = randomBytes(32), setup = server.createSetup(), password = "Fictional only 🌙";
  const secretKey = generateSecretKey(), bootstrap = randomBytes(32).toString("base64url");
  const passwordDb = randomBytes(32).toString("hex");
  const scratch = await mkdtemp(join(tmpdir(), "life-security-http-"));
  const tcp = tcpServer();
  await new Promise<void>(resolve => tcp.listen(0, "127.0.0.1", resolve));
  const pgPort = portOf(tcp);
  await new Promise<void>(resolve => tcp.close(() => resolve()));
  const pg = new EmbeddedPostgres({ databaseDir: join(scratch, "data"), port: pgPort, password: passwordDb,
    onError() {}, onLog() {}, persistent: false });
  const service = httpServer();
  let sql: Sql | undefined;
  let started = false;
  let browser;
  try {
    await pg.initialise();
    await pg.start();
    started = true;
    const connect = () => postgres({ host: "127.0.0.1", port: pgPort, database: "postgres", user: "postgres", password: passwordDb });
    sql = connect();
    const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
    await sql.begin(tx => tx.unsafe(schema));
    await installAccount(sql, bootstrap);
    await new Promise<void>(resolve => service.listen(0, "127.0.0.1", resolve));
    const port = portOf(service);
    const folder = dirname(fileURLToPath(import.meta.url));
    const bundle = await build({ entryPoints: [join(folder, "browser.ts")], bundle: true, write: false, format: "iife" });
    const assets = {
      "/": { contentType: "text/html", content: await readFile(join(folder, "index.html"), "utf8") },
      "/app.js": { contentType: "application/javascript", content: bundle.outputFiles[0].text },
    };
    let route = stagingHandler(new AuthAuthority(sql, setup, stateKey, { audience, proof }), port, assets);
    service.on("request", (request, response) => void route(request, response));
    const base = `http://localhost:${port}`;
    const call = (platform: string, path: string, body?: object, headers: Record<string, string> = {}) =>
      fetch(`${base}/api/${platform}/${path}`, {
        ...(body && { method: "POST", body: JSON.stringify(body) }),
        headers: {
          ...(body && { "Content-Type": "application/json" }),
          ...(platform === "web" && body && { Origin: base }),
          ...headers,
        },
      });
    assert.equal((await call("web", "login/start", { request: "x" }, { Origin: "https://example.invalid" })).status, 403);
    assert.equal((await call("windows", "login/start", { request: "x" }, { Origin: base })).status, 403);
    assert.equal((await call("android", "me")).status, 401);
    assert.equal((await call("web", "owner/pair", { email: "no@example.invalid", label: "No" })).status, 401);
    assert.equal((await call("web", "register/start", { bootstrap, request: "invalid" })).status, 401);

    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base);
    await page.locator("#login").waitFor({ state: "visible" });
    await page.locator('[name="password"]').fill(password);
    await page.locator('[name="key"]').fill(secretKey);
    await page.locator('[name="bootstrap"]').fill(bootstrap);
    await page.locator("#submit").click();
    await page.locator("#account").waitFor({ state: "visible", timeout: 10_000 });
    const cookies = await context.cookies();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every(cookie => cookie.httpOnly && cookie.secure && cookie.sameSite === "Strict"));
    assert.equal(await page.evaluate(() => document.cookie), "");
    const web = { Cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join("; ") };
    assert.equal((await call("web", "me", undefined, web)).status, 200);

    const { salt } = await (await call("web", "status")).json();
    const keys = await deriveAccountKeys(password, secretKey, decodeBase64Url(salt));
    async function begin(platform: "windows" | "android") {
      const client = await startLogin(keys.authentication, stagingIdentity);
      const start = await call(platform, "login/start", { request: client.startLoginRequest });
      assert.equal(start.status, 200);
      const { challenge, response } = await start.json();
      return { challenge, proof: client.finish(response) };
    }
    const native = await begin("windows");
    await sql.end();
    sql = connect();
    route = stagingHandler(new AuthAuthority(sql, setup, stateKey, { audience, proof }), port, assets);
    const competing = await Promise.all([
      call("windows", "login/finish", native), call("windows", "login/finish", native),
    ]);
    assert.deepEqual(competing.map(value => value.status).sort(), [200, 401]);
    const windows = await competing.find(value => value.ok)!.json();
    assert.equal((await call("android", "me", undefined, { Authorization: `Bearer ${windows.access}` })).status, 401);
    const refreshes = await Promise.all([
      call("windows", "session/refresh", { refresh: windows.refresh }),
      call("windows", "session/refresh", { refresh: windows.refresh }),
    ]);
    assert.deepEqual(refreshes.map(value => value.status).sort(), [200, 401]);
    const rotated = await refreshes.find(value => value.ok)!.json();
    const active = await call("windows", "me", undefined, { Authorization: `Bearer ${rotated.access}` });
    assert.equal(active.status, 200);
    const revoked = await call("web", "device/revoke", { device: (await active.json()).device }, web);
    assert.equal(revoked.status, 200);
    assert.equal((await call("windows", "session/refresh", { refresh: rotated.refresh })).status, 401);

    let pending = await (await call("android", "google/start", {})).json();
    const unknown = { nonce: pending.nonce, idToken: assertion("unknown", "no@example.invalid", pending.nonce) };
    assert.equal((await call("android", "google/finish", unknown)).status, 403);
    assert.equal((await call("android", "google/finish", unknown)).status, 401);

    const issuePair = async (email: string, label: string) => {
      const paired = await call("web", "owner/pair", { email, label }, web);
      assert.equal(paired.status, 200);
      const { pairingCode } = await paired.json();
      return (await call("android", "google/start", { pairingCode })).json();
    };
    pending = await issuePair("owner@example.invalid", "Expected");
    assert.equal((await call("android", "google/finish", {
      nonce: pending.nonce, idToken: assertion("wrong", "other@example.invalid", pending.nonce),
    })).status, 403);
    const android: { access: string; refresh: string }[] = [];
    for (const identity of ["a", "b", "c", "random"]) {
      const email = `owner-${identity}@example.invalid`;
      pending = await issuePair(email, `Fictional ${identity}`);
      const accepted = await call("android", "google/finish", {
        nonce: pending.nonce, idToken: assertion(identity, email, pending.nonce),
      });
      assert.equal(accepted.status, 200);
      const { grant } = await accepted.json();
      const attempt = await begin("android");
      const session = await call("android", "login/finish", { ...attempt, grant });
      assert.equal(session.status, 200);
      android.push(await session.json());
    }
    assert.equal((await call("android", "login/finish", await begin("android"))).status, 401);
    assert.equal((await call("android", "me", undefined, { Authorization: `Bearer ${android[3].access}` })).status, 200);
    assert.equal((await call("web", "owner/revoke", { subject: "random" }, web)).status, 200);
    assert.equal((await call("android", "session/refresh", { refresh: android[3].refresh })).status, 401);
    assert.equal((await call("android", "me", undefined, { Authorization: `Bearer ${android[3].access}` })).status, 401);
    pending = await (await call("android", "google/start", {})).json();
    assert.equal((await call("android", "google/finish", {
      nonce: pending.nonce, idToken: assertion("random", "owner-random@example.invalid", pending.nonce),
    })).status, 403);
    for (const primary of android.slice(0, 3)) {
      assert.equal((await call("android", "me", undefined, { Authorization: `Bearer ${primary.access}` })).status, 200);
    }
    await sql`update life_auth.device set owner_expires_at = clock_timestamp() - interval '1 hour' where subject = 'c'`;
    assert.equal((await call("android", "session/refresh", { refresh: android[2].refresh })).status, 401);
    const stored = await sql`select encode(access_digest, 'hex') as digest from life_auth.session`;
    assert.ok(stored.every(row => /^[0-9a-f]{64}$/u.test(row.digest)));
    assert.ok(!JSON.stringify(stored).includes(windows.access));
    assert.equal((await call("web", "session/logout", {}, web)).status, 200);
    assert.equal((await call("web", "me", undefined, web)).status, 401);
    // Incorrect locally derived keys fail against the durable account through the real HTTP endpoint.
    for (const [attemptPassword, attemptSecret] of [[password + " wrong", secretKey], [password, generateSecretKey()]]) {
      const incorrect = await deriveAccountKeys(attemptPassword, attemptSecret, decodeBase64Url(salt));
      const client = await startLogin(incorrect.authentication, stagingIdentity);
      const start = await call("windows", "login/start", { request: client.startLoginRequest });
      assert.equal(start.status, 200);
      const { response } = await start.json();
      assert.throws(() => client.finish(response), /Authentication failed/u);
    }
  } finally {
    await browser?.close();
    await new Promise<void>(resolve => service.close(() => resolve()));
    await sql?.end();
    if (started) await pg.stop();
    await rm(scratch, { recursive: true, force: true });
  }
});
