import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { request } from "node:https";
import { productionIdentity } from "../authority/profile.ts";
import { startLogin } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys } from "../vault.ts";
import { openVault } from "../production/portal-vault.ts";
import { openShadow, readWorkspace, sealShadow, shadowDigest, shadowPaths, workspace, type Shadow } from "../shadow.ts";
import { appOrigin as app, issuerOrigin, verifiedPilot } from "./pilot-target.ts";

// Explicitly disposable account only. The ordinary smoke test never creates a vault.
const name = process.argv[2] ?? "";
if (!/^shadow-[a-z0-9-]{8,23}$/u.test(name)) throw new Error("Use a fresh shadow- pilot");
const { fixture, ca } = await verifiedPilot(name);
const browser = await chromium.launch();
const api = app + "/api/security-v2/";
// Exercise the native HTTPS contract with real, disposable platform grants.
// Do not log or put bearer grants into assertion output.
function native(url: string, status: number, body?: object, access?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = request(url, { ca, rejectUnauthorized: true, signal: AbortSignal.timeout(10_000),
      method: body ? "POST" : "GET", headers: {
        ...(body && { "Content-Type": "application/json" }), ...(access && { Authorization: "Bearer " + access }),
      } }, res => {
      const parts: Buffer[] = [];
      res.on("data", chunk => parts.push(chunk));
      res.on("error", reject);
      res.on("end", () => res.statusCode === status ? resolve(Buffer.concat(parts))
        : reject(new Error("Unexpected native status " + res.statusCode + " on " + new URL(url).pathname)));
    });
    req.on("error", reject);
    req.end(body && JSON.stringify(body));
  });
}

async function nativeRecovery(page: Page, source: Buffer, existing: Shadow) {
  const manage = async (path: string, data: object) => {
    const result = await page.request.post(api + path, { data, headers: { Origin: app } });
    assert.equal(result.status(), 200);
    return result.json();
  };
  const enroll = async (platform: "windows" | "tauri") => {
    const issuer = issuerOrigin + "/api/" + platform + "/";
    const { salt } = JSON.parse((await native(issuer + "status", 200)).toString());
    const keys = await deriveAccountKeys(fixture.password, fixture.secretKey, decodeBase64Url(salt));
    try {
      const login = await startLogin(keys.authentication, productionIdentity);
      const pending = JSON.parse((await native(issuer + "login/start", 200, { request: login.startLoginRequest })).toString());
      const { deviceGrant } = await manage("device/approve", { platform });
      const { access } = JSON.parse((await native(issuer + "login/finish", 200, {
        challenge: pending.challenge, proof: login.finish(pending.response), deviceGrant,
      })).toString());
      const { device } = JSON.parse((await native(issuer + "me", 200, undefined, access)).toString());
      const { vault } = JSON.parse((await native(issuer + "vault", 200, undefined, access)).toString());
      return { access, device, key: await openVault(vault, keys.unlock), account: vault.accountId };
    } finally { keys.authentication.fill(0); keys.unlock.fill(0); }
  };
  const windows = await enroll("windows");
  const tauri = await enroll("tauri");
  try {
    const scope = { ...workspace, keyEpoch: 1 };
    const get = async (access: string) => JSON.parse((await native(api + "shadow", 200, undefined, access)).toString()).head;
    const head = await get(windows.access);
    assert.equal(await shadowDigest(head), await shadowDigest(existing));
    const plain = await openShadow(windows.key, windows.account, scope, head);
    assert.ok(source.equals(plain));
    const rows = readWorkspace(plain);
    plain.fill(0);
    assert.equal(rows.length, shadowPaths.length);
    await native(api + "shadow-sms", 403, {}, windows.access);
    const sealed = async (client: typeof windows, parent: Shadow, bytes: Uint8Array<ArrayBuffer>) =>
      sealShadow(client.key, client.account, { ...scope, operationId: crypto.randomUUID(),
        revision: parent.revision + 1, previous: await shadowDigest(parent) }, bytes);
    // Rehearse competing offline copies without touching the ordinary documents.
    const changed = new TextEncoder().encode(JSON.stringify(rows.map(([path], i) =>
      [path, JSON.stringify({ marker: "fixture-private-" + i })])));
    const update = await sealed(windows, head, changed);
    const concurrent = await sealed(tauri, head, changed);
    await native(api + "shadow", 200, update, windows.access);
    await native(api + "shadow", 409, concurrent, tauri.access);
    const copy = await get(tauri.access);
    const verified = await openShadow(tauri.key, tauri.account, scope, copy);
    assert.ok(Buffer.from(verified).equals(changed));
    verified.fill(0);
    assert.ok(!JSON.stringify(copy).includes("fixture-private-"));
    await manage("device/revoke", { device: windows.device });
    await native(api + "shadow", 401, undefined, windows.access);
    await native(api + "shadow", 401, update, windows.access);
    const restore = await sealed(tauri, copy, Uint8Array.from(source));
    await native(api + "shadow", 200, restore, tauri.access);
    await manage("device/revoke", { device: tauri.device });
    await native(api + "shadow", 401, undefined, tauri.access);
  } finally { windows.key.fill(0); tauri.key.fill(0); }
}
async function session() {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await context.route("**/*", route => new URL(route.request().url()).origin === app ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(api + "portal");
  await page.locator('#login input[name="password"]').fill(fixture.password);
  await page.locator('#login input[name="key"]').fill(fixture.secretKey);
  await page.locator("#submit").click();
  await page.locator("#vault-tab").click();
  return page;
}
async function verify(page: Page, revision = 1) {
  await page.locator("#shadow-check").click();
  await page.locator("#status").filter({ hasText: "Хувилбар " + revision + "." }).waitFor();
  const safe = await page.evaluate(() => {
    const rows = Object.entries(localStorage).filter(([key]) => key.startsWith("life:shadow-v1:"));
    return rows.length === 2 && rows.some(([key]) => key.endsWith(":report")) &&
      rows.every(([, value]) => Array.isArray(JSON.parse(value).parts) &&
        !/fixture-expense|Fictional|spend\/data|987654|765432|LV1-/u.test(value));
  });
  assert.ok(safe);
}
try {
  const fresh = await browser.newContext({ ignoreHTTPSErrors: true });
  for (const path of ["shadow", "shadow-source", "shadow-sms"]) {
    assert.equal((await fresh.request.get(api + path, { headers: { "x-mobile-secret": fixture.legacyMobile } })).status(), 401);
  }
  const first = await session();
  const before = await first.request.get(api + "vault");
  if ((await before.json()).vault !== null) throw new Error("Refusing to modify an existing vault");
  await first.locator("#vault-generate").click();
  await first.locator("#vault-generated:not(:empty)").waitFor();
  const recovery = await first.locator("#vault-generated").innerText();
  for (const [key, value] of Object.entries({ confirmation: recovery, password: fixture.password, key: fixture.secretKey })) {
    await first.locator('#vault-create input[name="' + key + '"]').fill(value);
  }
  await first.locator("#vault-create .primary").click();
  await first.locator('#vault-unlock input[name="password"]').fill(fixture.password);
  await first.locator('#vault-unlock input[name="key"]').fill(fixture.secretKey);
  await first.locator("#vault-unlock .primary").click();
  const source = await first.request.get(api + "shadow-source");
  assert.equal(source.status(), 200);
  assert.equal(source.headers()["cache-control"], "no-store");
  const sourceBytes = await source.body();
  const post = (data: object, origin = app) => first.request.post(api + "shadow", { data, headers: { Origin: origin } });
  assert.equal((await first.request.post(api + "shadow-sms", { data: {}, headers: { Origin: app } })).status(), 403);
  assert.equal((await post({})).status(), 400);
  assert.equal((await post({}, "https://foreign.invalid")).status(), 403);
  // Drop the first response after PostgreSQL commits it.
  await first.route(api + "shadow", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort();
  });
  await first.locator("#shadow-check").click();
  await first.locator("#status[data-error=true]").waitFor();
  await first.unroute(api + "shadow");
  await verify(first);
  await first.locator("#shadow-summary").filter({ hasText: /зарлага/u }).waitFor();
  const writes: string[] = [];
  first.on("request", request => {
    if (request.method() !== "GET" || request.url().includes("fixture-preview")) writes.push(request.method());
  });
  await first.locator("#shadow-command").fill("00 42.02 food fixture-preview");
  await first.locator("#shadow-preview").click();
  await first.locator("#shadow-summary").filter({ hasText: /42\.02/u }).waitFor();
  assert.deepEqual(writes, []);
  assert.ok(!await first.evaluate(() => JSON.stringify(localStorage).includes("fixture-preview")));
  const { head } = await (await first.request.get(api + "shadow")).json();
  assert.ok(head.revision === 1 && !JSON.stringify(head).includes("fixture-expense"));
  assert.equal((await post({ ...head, extra: "unexpected" })).status(), 400);
  assert.equal((await post({ ...head, operationId: crypto.randomUUID() })).status(), 409);
  await first.locator("#vault-lock").click();
  assert.equal(await first.locator("#shadow-summary").textContent(), "");
  assert.equal(await first.locator("#shadow-command").inputValue(), "");
  await first.context().close();
  const second = await session();
  await second.locator('#vault-restore input[name="recovery"]').fill(recovery);
  await second.locator("#vault-restore button").click();
  await verify(second);
  assert.equal((await (await second.request.get(api + "shadow")).json()).head.operationId, head.operationId);
  assert.ok(sourceBytes.equals(await (await second.request.get(api + "shadow-source")).body()));
  await nativeRecovery(second, sourceBytes, head);
  // The ordinary hub tab relays only an invalidation after a private event.
  // A read must catch up through the intermediate revision without a POST.
  let refreshWrites = 0;
  second.on("request", r => { if (r.method() === "POST" && r.url() === api + "shadow") refreshWrites++; });
  await second.evaluate(() => {
    const channel = new BroadcastChannel("life-shadow-v1");
    channel.postMessage("refresh");
    channel.close();
  });
  await second.waitForFunction(() => Object.entries(localStorage).some(([name, value]) =>
    name.startsWith("life:shadow-v1:") && name.endsWith(":snapshot") && JSON.parse(value).revision === 3));
  assert.equal(refreshWrites, 0);
  await verify(second, 3);
  assert.ok(sourceBytes.equals(await (await second.request.get(api + "shadow-source")).body()));
  await second.locator("#vault-lock").click();
  assert.ok(await second.locator("#shadow-check").isHidden());
  console.log("Shadow pilot passed access checks, loss of a committed reply, encrypted cache, report, clean recovery, competing native API writes and revocation.");
} finally { await browser.close(); }
