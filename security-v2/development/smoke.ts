import assert from "node:assert/strict";
import { chromium, type BrowserContextOptions } from "playwright";
import { appOrigin as app, issuerOrigin, verifiedPilot } from "./pilot-target.ts";

const { fixture } = await verifiedPilot(process.argv[2] ?? "default");
const browser = await chromium.launch();
const portal = app + "/api/security-v2/portal";
const session = app + "/api/security-v2/me";
const appSession = app + "/api/security-v2/app-session";

async function newContext(storageState?: BrowserContextOptions["storageState"]) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", storageState });
  await context.route("**/*", route => {
    const origin = new URL(route.request().url()).origin;
    return origin === app || origin === issuerOrigin ? route.continue() : route.abort();
  });
  return context;
}

try {
  const context = await newContext();
  const page = await context.newPage();
  const unauthenticated = await context.request.get(app + "/api/kotlin");
  assert.equal(unauthenticated.status(), 401);
  for (const identity of [undefined, "wrong"]) {
    const headers: Record<string, string> = { "x-sms-secret": fixture.legacySms };
    if (identity) headers["x-life-synthetic-id"] = identity;
    const rejected = await context.request.post(app + "/api", { headers, data: {} });
    assert.equal(rejected.status(), 403);
    assert.equal((await rejected.json()).error, "environment_mismatch");
  }
  assert.equal((await context.request.get(appSession)).status(), 401);
  // Reproduce a separately deployed issuer that hides its own app link.
  await page.route(portal + ".js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const hidden = source.replace(/(element\("open-app"\)\.hidden = )!proxied;/u, "$1true;");
    assert.notEqual(hidden, source, "Expected the issuer's open-app visibility assignment");
    await route.fulfill({ response, body: hidden });
  });
  await page.goto(app + "/");
  const password = page.locator('#login input[name="password"]');
  const key = page.locator('#login input[name="key"]');
  const invalidKey = fixture.secretKey.slice(0, -1) + (fixture.secretKey.endsWith("0") ? "1" : "0");
  for (const [attemptPassword, attemptKey] of [[fixture.password + "-invalid", fixture.secretKey], [fixture.password, invalidKey]]) {
    await password.fill(attemptPassword, { timeout: 12_000 });
    await key.fill(attemptKey);
    await page.locator("#submit").click();
    await page.locator("#status").filter({ hasText: /\S/u }).waitFor({ state: "visible", timeout: 12_000 });
    assert.equal((await context.request.get(session)).status(), 401);
  }
  await password.fill(fixture.password);
  await key.fill(fixture.secretKey);
  await page.locator("#submit").click();
  await page.waitForURL(app + "/");
  await page.getByRole("heading", { name: "Өдрийн тойм" }).waitFor();
  assert.equal((await context.request.get(appSession)).status(), 204);
  const cookies = (await context.cookies()).filter(cookie => cookie.name.startsWith("__Host-life-v2-"));
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(cookie => cookie.secure && cookie.httpOnly && cookie.sameSite === "Strict"));
  const wrongOrigin = await context.request.post(app + "/api/security-v2/session/logout", {
    headers: { Origin: "https://foreign.invalid" }, data: {},
  });
  assert.equal(wrongOrigin.status(), 403);

  // Opening the portal directly keeps device management accessible.
  await page.goto(portal);
  await page.locator("#devices .current").waitFor({ state: "visible", timeout: 12_000 });
  assert.ok(await page.locator("#devices .active").count() >= 1);
  await page.getByRole("link", { name: "Life-ийг нээх" }).click();
  await page.waitForURL(app + "/");
  assert.equal((await context.request.get(session)).status(), 200);

  // An issuer session alone must not bounce between the hub and the portal.
  await page.route(appSession, route => route.fulfill({ status: 503 }));
  const gaming = portal + "?from=%2Fgaming";
  await page.goto(gaming);
  await page.locator("#status[data-error=true]").waitFor();
  assert.equal(page.url(), gaming);
  await page.unroute(appSession);
  await page.reload();
  await page.waitForURL(app + "/gaming");
  await page.locator("#main-content").waitFor();

  // A protected deep link also returns automatically after refresh-cookie rotation.
  await context.clearCookies({ name: "__Host-life-v2-access" });
  await page.goto(app + "/gaming");
  await page.waitForURL(app + "/gaming");
  await page.locator("#main-content").waitFor();
  assert.equal((await context.request.get(appSession)).status(), 204);

  const saved = await context.storageState();
  const restarted = await newContext({ ...saved, cookies: saved.cookies.filter(cookie => cookie.name !== "__Host-life-v2-access") });
  const reopened = await restarted.newPage();
  await restarted.route(session, route => route.abort());
  await reopened.goto(portal + "?from=%2F#add-windows");
  await reopened.locator("#status").filter({ hasText: /\S/u }).waitFor({ state: "visible", timeout: 12_000 });
  assert.equal(await reopened.locator("#account").isVisible(), false);
  await restarted.unroute(session);
  await reopened.reload();
  await reopened.locator("#approval").waitFor({ state: "visible", timeout: 12_000 });
  assert.equal(await reopened.locator("#device-approval select").inputValue(), "windows");
  assert.equal(await reopened.locator("#device-code").textContent(), "");
  await reopened.keyboard.press("Escape");
  const rotated = (await restarted.cookies()).filter(cookie => cookie.name.startsWith("__Host-life-v2-"));
  assert.equal(rotated.length, 2);
  assert.ok(rotated.every(cookie => cookies.every(previous => previous.value !== cookie.value)));
  assert.equal((await context.request.get(session)).status(), 401);
  assert.equal((await restarted.request.get(session)).status(), 200);
  await reopened.locator("#logout").click();
  await reopened.locator("#login").waitFor({ state: "visible" });
  assert.equal((await restarted.request.get(session)).status(), 401);
  assert.equal((await restarted.request.get(appSession)).status(), 401);
  assert.equal((await restarted.request.get(session, {
    headers: { Cookie: rotated.map(cookie => cookie.name + "=" + cookie.value).join("; ") },
  })).status(), 401);
  console.log("Web passed credential rejection, automatic dashboard and deep-link return, verifier failure, device approval, session rotation, offline retry and logout");
} finally {
  await browser.close();
}
