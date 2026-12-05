import assert from "node:assert/strict";
import { chromium } from "playwright";
import { appOrigin as app, issuerOrigin, verifiedPilot } from "./pilot-target.ts";

const { fixture } = await verifiedPilot(process.argv[2] ?? "default");
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await context.route("**/*", route => {
    const origin = new URL(route.request().url()).origin;
    return origin === app || origin === issuerOrigin ? route.continue() : route.abort();
  });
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
  await page.goto(app + "/login");
  await page.locator('#login input[name="password"]').fill(fixture.password, { timeout: 12_000 });
  await page.locator('#login input[name="key"]').fill(fixture.secretKey);
  await page.locator("#submit").click();
  await page.locator("#account").waitFor({ state: "visible", timeout: 12_000 });
  const cookies = (await context.cookies()).filter(cookie => cookie.name.startsWith("__Host-life-v2-"));
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(cookie => cookie.secure && cookie.httpOnly && cookie.sameSite === "Strict"));
  const wrongOrigin = await context.request.post(app + "/api/security-v2/session/logout", {
    headers: { Origin: "https://foreign.invalid" }, data: {},
  });
  assert.equal(wrongOrigin.status(), 403);
  await page.getByRole("link", { name: "Life-ийг нээх" }).click();
  await page.waitForURL(app + "/");
  assert.equal((await context.request.get(app + "/api/security-v2/me")).status(), 200);
  await page.goto(app + "/api/security-v2/portal");
  await page.locator("#logout").click();
  await page.locator("#login").waitFor({ state: "visible" });
  assert.equal((await context.request.get(app + "/api/security-v2/me")).status(), 401);
  assert.equal((await context.request.get(app + "/api/security-v2/me", {
    headers: { Cookie: cookies.map(cookie => cookie.name + "=" + cookie.value).join("; ") },
  })).status(), 401);
  console.log("Shipping Web completed HTTPS sign-in, protected navigation, cookie verification, CSRF rejection and logout");
} finally {
  await browser.close();
}
