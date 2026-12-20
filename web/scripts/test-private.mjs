// Run only in the loopback-only synthetic test sandbox, after build-private.
import { chromium } from "@playwright/test";
import { server as opaque, ready } from "@serenity-kit/opaque";
import { startRegistration } from "../../security-v2/pake-client.ts";
import { productionIdentity, productionMarker, kdfProfile } from "../../security-v2/authority/profile.ts";
import { createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { assertSyntheticSandbox } from "../../security-v2/development/isolation.ts";
import { workspacePage } from "../src/private/page.ts";
import { newCredentialSalt, newVaultKey, generateSecretKey, deriveAccountKeys, encodeBase64Url } from "../../security-v2/vault.ts";
import { createVault, openVault } from "../../security-v2/production/portal-vault.ts";
import { privateWorkspace, emptyWorkspace, sealShadow, shadowDigest, openShadow, readWorkspace } from "../../security-v2/shadow.ts";

assertSyntheticSandbox(process.env);
const network = await readFile("/proc/net/dev", "utf8");
assert.ok(network.includes("lo:") && network.trim().split("\n").length === 3, "Use an isolated network namespace");
const password = crypto.randomUUID();
const secret = generateSecretKey();
const salt = newCredentialSalt();
const keys = await deriveAccountKeys(password, secret, salt);
const vault = { ...await createVault(keys.unlock, newVaultKey()), revision: 1 };
const key = await openVault(vault, keys.unlock);
const epoch = { ...privateWorkspace, keyEpoch: 1 };
const rows = readWorkspace(emptyWorkspace(new Date()));
const spend = rows.find(([path]) => path === "spend/data.json");
const raw = JSON.parse(spend[1]);
raw.data.expenses = [{ id: "fixture", note: "Synthetic purchase", amount: 7.25, category: "other",
  date: new Date().toISOString().slice(0, 10), createdAt: new Date().toISOString() }];
raw.data.futureField = "preserved";
spend[1] = JSON.stringify(raw);
let head = await sealShadow(key, vault.accountId, { ...epoch, revision: 1, previous: null, operationId: crypto.randomUUID() },
  new TextEncoder().encode(JSON.stringify(rows)));
await ready;
const setup = opaque.createSetup();
const registration = await startRegistration(keys.authentication, productionIdentity);
const registered = opaque.createRegistrationResponse({ serverSetup: setup, userIdentifier: productionIdentity.client,
  registrationRequest: registration.registrationRequest });
const registrationRecord = registration.finish(registered.registrationResponse);
let challenge;
let challengeId, trustedKey, pending;
let browserDevice = true;
const nonce = () => randomBytes(32).toString("base64url");
const checkProof = (body, action, expected) => {
  assert.equal(body.challenge, expected);
  assert.ok(verify("sha256", Buffer.from(`device-key:web:${action}:${expected}`),
    { key: trustedKey, dsaEncoding: "ieee-p1363" }, Buffer.from(body.signature, "base64url")));
};
let authenticated = false;
let renewable = false;
let device = crypto.randomUUID();
let loginCount = 0, renewalCount = 0;
const requests = [];
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  requests.push(req.method + " " + path);
  res.setHeader("Cache-Control", "no-store");
  if (path === "/workspace") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    return res.end(workspacePage);
  }
  if (["/life-private/frame.html", "/life-private/workspace.js", "/life-private/workspace.css"].includes(path)) {
    res.setHeader("Content-Type", path.endsWith("html") ? "text/html" : path.endsWith("css") ? "text/css" : "text/javascript");
    return res.end(await readFile("public" + path));
  }
  res.setHeader("Content-Type", "application/json");
  if (req.method === "POST") {
    let text = "";
    for await (const part of req) text += part;
    assert.ok(!text.includes("Synthetic purchase") && !text.includes(password) && !text.includes(secret));
    const next = JSON.parse(text);
    if (path.endsWith("/login/start")) {
      challenge = opaque.startLogin({ serverSetup: setup, registrationRecord,
        startLoginRequest: next.request, userIdentifier: productionIdentity.client, identifiers: productionIdentity });
      challengeId = nonce();
      return res.end(JSON.stringify({ challenge: challengeId, response: challenge.loginResponse }));
    }
    if (path.endsWith("/login/finish")) {
      if (browserDevice) {
        trustedKey = createPublicKey({ key: Buffer.from(next.publicKey, "base64url"), type: "spki", format: "der" });
        checkProof(next, "login", challengeId);
      } else {
        assert.equal(next.publicKey, undefined);
        assert.equal(next.challenge, challengeId);
      }
      opaque.finishLogin({ serverLoginState: challenge.serverLoginState, finishLoginRequest: next.proof,
        identifiers: productionIdentity });
      authenticated = true;
      renewable = !browserDevice;
      device = crypto.randomUUID();
      loginCount++;
      return res.end("{}");
    }
    const proof = path.match(/\/device\/(resume|forget)\/(start|finish)$/u);
    if (proof) {
      const [, action, phase] = proof;
      if (!trustedKey) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "device_not_trusted" }));
      }
      if (phase === "start") {
        assert.equal(next.publicKey, trustedKey.export({ type: "spki", format: "der" }).toString("base64url"));
        pending = nonce();
        return res.end(JSON.stringify({ challenge: pending }));
      }
      checkProof(next, action, pending);
      pending = undefined;
      authenticated = action === "resume";
      if (authenticated) renewalCount++;
      else trustedKey = undefined;
      return res.end("{}");
    }
    if (path.endsWith("/session/refresh")) {
      if (!renewable) res.statusCode = 401;
      else { authenticated = true; renewalCount++; }
      return res.end("{}");
    }
    if (path.endsWith("/session/logout")) {
      authenticated = renewable = false;
      return res.end("{}");
    }
    assert.equal(path, "/api/security-v2/shadow");
    assert.ok(authenticated);
    assert.equal(next.previous, await shadowDigest(head));
    assert.equal(next.revision, head.revision + 1);
    head = next;
    return res.end(JSON.stringify({ digest: await shadowDigest(head), revision: head.revision }));
  }
  if (!authenticated && !path.endsWith("/status")) {
    res.statusCode = 401;
    return res.end("{}");
  }
  const data = {
    "/api/security-v2/status": { environment: productionMarker, profile: kdfProfile, registered: true,
      browserDevice, encryptedOnly: true, vaultEnabled: true, salt: encodeBase64Url(salt) },
    "/api/security-v2/me": { environment: productionMarker, platform: "web", device, serverTime: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 600000).toISOString() },
    "/api/security-v2/vault": { vault, salt: encodeBase64Url(salt) },
    "/api/security-v2/vault-state": { privateOnly: true, realtime: null },
    "/api/security-v2/shadow": { privateOnly: true, head },
    "/api/security-v2/shadow-sms": { records: [], next: null },
  }[path];
  if (!data) res.statusCode = 404;
  res.end(JSON.stringify(data ?? {}));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const startBrowser = () => chromium.launchPersistentContext("/tmp/life-reopen", {
  viewport: { width: 1360, height: 950 }, headless: true,
});
let browser = await startBrowser();
try {
  const errors = [];
  async function visit() {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.clock.install();
    page.on("pageerror", e => { errors.push(e.message); console.log("Error", e.stack?.slice(0, 450)); });
    page.on("console", msg => {
      if (msg.type() === "error" && !/401|404/u.test(msg.text())) errors.push(msg.text().slice(0, 140));
    });
    await page.goto("http://127.0.0.1:" + server.address().port + "/workspace");
    return { page, frame: page.frameLocator("iframe") };
  }
  let { page, frame } = await visit();
  const unlock = async () => {
    await page.locator("#enter:enabled").waitFor();
    await page.locator("#password").fill(password);
    await page.locator("#secret").fill(secret);
    await page.locator("#enter").click();
    await frame.locator("#main-content").waitFor();
  };
  await unlock();
  await frame.getByText("Synthetic purchase", { exact: true }).first().waitFor();
  assert.equal(loginCount, 1);
  assert.equal(await page.locator("#temporary").isHidden(), true);
  assert.equal(await page.evaluate(async () => new Promise(resolve => {
    const db = indexedDB.open("life-protected-workspace");
    db.onsuccess = () => {
      const store = db.result.transaction("device").objectStore("device");
      const read = store.get("current");
      const signer = store.get("signer");
      signer.onsuccess = () => resolve(!read.result.protector.extractable && read.result.sealed.byteLength === 48
        && !signer.result.privateKey.extractable && signer.result.privateKey.algorithm.name === "ECDSA");
    };
  })), true);
  // Close the browser process and its access session. Only the encrypted
  // profile and non-exportable signing key survive this cold start.
  await browser.close();
  authenticated = false;
  browser = await startBrowser();
  ({ page, frame } = await visit());
  await frame.getByText("Synthetic purchase", { exact: true }).first().waitFor();
  assert.equal(renewalCount, 1);
  assert.equal(loginCount, 1);
  // A foreground workspace outlives the management window, then rotates
  // its grant without replacing the frame or reusing the login inputs.
  const stillOpen = await page.locator("iframe").elementHandle();
  await page.clock.fastForward(301_000);
  assert.ok(await stillOpen.evaluate(frame => frame.isConnected));
  authenticated = false;
  const renewed = page.waitForResponse(response => response.url().endsWith("/me") && response.ok(), { timeout: 5000 });
  await page.clock.fastForward(275_000);
  await renewed;
  assert.equal(renewalCount, 2);
  assert.equal(loginCount, 1);
  assert.ok(await stillOpen.evaluate(frame => frame.isConnected));
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await page.locator("iframe").count(), 0);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await frame.getByText("Synthetic purchase", { exact: true }).first().waitFor();
  assert.equal(loginCount, 1);
  assert.equal(await page.locator("#save").isDisabled(), true);
  await frame.getByRole("button", { name: "Зарлага нэмэх", exact: true }).first().click();
  await frame.locator("#amount").fill("12");
  await frame.locator("#note").fill("Second fixture");
  await frame.locator(".expense-form button[type=submit]").click();
  await frame.locator(".expense-form").waitFor({ state: "hidden" });
  await page.locator("#save:enabled").waitFor();
  assert.equal(head.revision, 1);
  await page.waitForFunction(() => sessionStorage.length > 0);
  assert.ok(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes("Second fixture"));
  await page.locator("#lock").click();
  await unlock();
  await frame.getByText("Second fixture", { exact: true }).first().waitFor();
  assert.equal(head.revision, 1);
  await page.locator("#save").click();
  await page.locator("#state").filter({ hasText: "Хадгаллаа" }).waitFor();
  assert.equal(head.revision, 2);
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  const saved = readWorkspace(await openShadow(key, vault.accountId, epoch, head));
  const data = JSON.parse(saved.find(([path]) => path === "spend/data.json")[1]).data;
  assert.equal(data.futureField, "preserved");
  assert.equal(data.expenses.length, 2);
  assert.equal(data.expenses[0].note, "Second fixture");
  assert.ok(JSON.parse(saved.find(([path]) => path === "spend/logs.json")[1]).data.entries.length > 0);
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes("Second fixture"));
  await page.locator("#lock").click();
  assert.equal(await page.locator("iframe").count(), 0);
  await unlock();
  await frame.getByText("Second fixture", { exact: true }).first().waitFor();
  await page.locator("#review").click();
  await page.locator("#preview[open]").waitFor();
  assert.equal(head.revision, 2);
  await page.locator("#cancel").click();
  await page.locator("#preview").waitFor({ state: "hidden" });
  assert.equal(head.revision, 2);
  await page.locator("#review").click();
  await page.locator("#confirm").click();
  await page.locator("#state").filter({ hasText: "Шифрлэсэн · 3" }).waitFor();
  assert.equal(head.revision, 3);
  for (const route of ["/finance", "/savings", "/loans", "/subscriptions", "/spend/transactions", "/spend/analytics", "/notes", "/movies", "/fasting", "/status", "/electricity", "/gaming", "/ai", "/life-inbox", "/spend/settings"]) {
    await frame.locator(`aside a[href="${route}"]`).first().click();
    await page.waitForTimeout(200);
    const content = await frame.locator("#main-content").innerText();
    if (route === "/life-inbox") assert.ok(!content.includes("шинэчилж чадсангүй"));
    assert.ok(content.length > 20 && !content.includes("Энэ хэсгийг нээж чадсангүй"), route);
  }
  await page.locator("#lock").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await unlock();
  await frame.getByText("Second fixture", { exact: true }).first().waitFor();
  assert.ok(await frame.locator(".v2-mobile-nav").isVisible());
  await page.locator("#lock").click();
  assert.equal(await page.locator("iframe").count(), 0);
  await page.locator("#enter:enabled").waitFor();
  await page.reload();
  await page.locator("#password").waitFor();
  assert.equal(await page.locator("iframe").count(), 0);
  await unlock();
  device = crypto.randomUUID();
  await page.reload();
  await page.locator("#password").waitFor();
  assert.equal(await page.locator("iframe").count(), 0);
  await unlock();
  await page.locator("#logout").click();
  await page.locator("#enter:enabled").waitFor();
  assert.ok(!authenticated && !renewable && !trustedKey);
  assert.ok(!requests.some(request => request.endsWith("/session/refresh")));
  await page.reload();
  await page.locator("#password").waitFor();
  assert.equal(loginCount, 1);
  assert.equal(requests.filter(request => request === "POST /api/security-v2/shadow").length, 2);
  await unlock();
  authenticated = false;
  trustedKey = undefined; // Revoked by the owner on another device.
  await page.reload();
  await page.locator("#password").waitFor();
  assert.equal(await page.locator("iframe").count(), 0);
  assert.equal(loginCount, 2);
  // A hub update may precede the issuer. Preserve bearer renewal, then
  // enroll only when the owner supplies credentials on a capable issuer.
  browserDevice = false;
  await unlock();
  authenticated = false;
  await page.reload();
  await frame.locator("#main-content").waitFor();
  assert.ok(renewable && !trustedKey);
  assert.equal(loginCount, 3);
  browserDevice = true;
  await page.locator("#lock").click();
  await unlock();
  assert.ok(!renewable && trustedKey);
  assert.equal(loginCount, 4);
  await page.locator("#logout").click();
  await page.locator("#enter:enabled").waitFor();
  assert.ok(!authenticated && !trustedKey);
  assert.ok(requests.every(request => !/kotlin|_serverFn|shadow-source/u.test(request)));
  assert.deepEqual(errors, []);
  console.log("Encrypted workspace sign-in, browser restart, renewal, save, lock, sign-out, revocation and navigation passed.");
} finally {
  await browser.close();
  server.close();
  key.fill(0);
}
