import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { request } from "node:https";
import { productionIdentity } from "../authority/profile.ts";
import { startLogin } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys } from "../vault.ts";
import { openVault } from "../production/portal-vault.ts";
import { openShadow, privateWorkspace, readWorkspace, sealShadow, shadowDigest, shadowPaths, workspace, type Shadow } from "../shadow.ts";
import { appOrigin as app, issuerOrigin, verifiedPilot } from "./pilot-target.ts";

// Explicitly disposable account only. The ordinary smoke test never creates a vault.
const name = process.argv[2] ?? "";
if (!/^(shadow|sealed)-[a-z0-9-]{8,23}$/u.test(name)) throw new Error("Use a fresh shadow- or sealed- pilot");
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
async function sealedStart(first: Page, recovery: string) {
  let leaked = false;
  let imports = 0;
  const watch = (page: Page) => page.on("request", r => {
    if (r.url() === api + "shadow-source") imports++;
    if ((r.url() + r.postData()).includes("private-start-marker")) leaked = true;
  });
  watch(first);
  const { vault } = await (await first.request.get(api + "vault")).json();
  const key = await openVault(vault, recovery);
  try {
    assert.equal((await first.request.get(api + "shadow-source")).status(), 404);
    const status = await (await first.request.get(api + "status")).json();
    assert.ok(status.vaultEnabled && status.encryptedOnly);
    const metadata = await (await first.request.get(api + "vault-state")).json();
    assert.deepEqual(metadata, { privateOnly: true, realtime: null });
    for (const route of ["/api/kotlin", "/api/reports/dispatch", "/api/cron", "/api/snapshot", "/api/security-v2/shadow-source"]) {
      assert.equal((await first.request.get(app + route)).status(), 404);
    }
    for (const route of ["/api", "/api/kotlin", "/api/kotlin?module=expense-create", "/api/kotlin?module=sms-relay",
      "/api/kotlin?module=quick-command", "/api/reports/dispatch", "/api/security-v2/machine/issue", "/_serverFn/test"]) {
      assert.equal((await first.request.post(app + route, { data: {}, headers: { Origin: app } })).status(), 404);
    }
    const initial = await (await first.request.get(api + "shadow")).json();
    assert.ok(initial.privateOnly && initial.head === null);
    await first.locator("#shadow-check").click();
    await first.locator("#status").filter({ hasText: "Хувилбар 1." }).waitFor();
    await first.locator("#shadow-command").fill("00 123.45 food private-start-marker");
    await first.locator("#shadow-preview").click();
    await first.locator("#shadow-save").click();
    await first.locator("#status").filter({ hasText: "Хувилбар 2." }).waitFor();
    const { head } = await (await first.request.get(api + "shadow")).json();
    const plain = await openShadow(key, vault.accountId, { ...privateWorkspace, keyEpoch: 1 }, head);
    const rows = new Map(readWorkspace(plain));
    plain.fill(0);
    const spend = JSON.parse(rows.get("spend/data.json")!).data;
    assert.ok(spend.expenses.length === 1 && spend.expenses[0].amount === 123.45 &&
      spend.expenses[0].note === "private-start-marker" && !JSON.stringify(head).includes("private-start-marker"));
    assert.ok([...rows.values()].filter(Boolean).length === 2);
    const summary = JSON.parse(rows.get("spend/summary.json")!);
    assert.equal(summary.vaultManual.totals.spending, 12345);
    assert.equal(summary.vaultWeekly.period.kind, "scheduled");
    assert.ok(!await first.evaluate(() => JSON.stringify(localStorage).includes("private-start-marker")));
    await first.context().close();
    const restored = await session();
    watch(restored);
    await restored.locator('#vault-restore input[name="recovery"]').fill(recovery);
    await restored.locator("#vault-restore button").click();
    await restored.locator("#shadow-check").click();
    await restored.locator("#status").filter({ hasText: "Хувилбар 2." }).waitFor();
    await restored.locator("#shadow-summary").filter({ hasText: /Сүүлд бүртгэсэн зарлага .*123[.,]45/u }).waitFor();
    await restored.locator("#shadow-report summary").click();
    await restored.locator("#shadow-report-text").filter({ hasText: /Явцын тайлан[\s\S]*123[.,]45/u }).waitFor();
    await restored.locator("#vault-lock").click();
    assert.equal(await restored.locator("#shadow-report-text").textContent(), "");
    assert.equal(await restored.locator("#shadow-summary").textContent(), "");
    assert.ok(!leaked && imports === 0);
    assert.equal((await (await restored.request.get(api + "shadow")).json()).head.operationId, head.operationId);
    console.log("PASS client-created ledger, ordinary routes refused, ciphertext-only purchase and clean recovery without source access.");
  } finally { key.fill(0); }
}

async function run() {
  const fresh = await browser.newContext({ ignoreHTTPSErrors: true });
  for (const path of ["shadow", "shadow-source", "shadow-sms"]) {
    assert.equal((await fresh.request.get(api + path, { headers: { "x-mobile-secret": fixture.legacyMobile } })).status(),
      name.startsWith("sealed-") && path === "shadow-source" ? 404 : 401);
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
  if (name.startsWith("sealed-")) return sealedStart(first, recovery);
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
  // Keep the Android grant check intact. Simulate a valid encrypted inbox
  // response here, separately from the Android outbox and HTTP writer tests.
  const { vault } = await (await second.request.get(api + "vault")).json();
  const key = await openVault(vault, recovery);
  try {
    const sms = await sealShadow(key, vault.accountId, { kind: "sms", recordId: "inbox", keyEpoch: 1,
      operationId: crypto.randomUUID(), revision: 1, previous: null }, new TextEncoder().encode(JSON.stringify({
      message: "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26.",
      date: "2026-01-02", timestamp: "2026-01-02T04:00:00Z", credited: true, amountMinor: 123401, balanceMinor: 321504,
    })));
    let hideInbox = false;
    const inbox = (page: Page) => page.route(api + "shadow-sms?*", route =>
      route.fulfill({ json: { records: hideInbox ? [] : [sms], next: null } }));
    await inbox(second);
    let leaked = false, imports = 0;
    second.on("request", r => {
      if (r.url() === api + "shadow-source") imports++;
      if (/fixture-private-note|321504|3,215|Tanii|spend\/data/u.test(r.url() + r.postData())) leaked = true;
    });
    const preview = async () => {
      await second.locator("#shadow-command").fill("00 42.02 food fixture-private-note");
      await second.locator("#shadow-preview").click();
      await second.locator("#shadow-save").waitFor();
    };
    await preview();
    await second.locator("#shadow-cancel").click();
    assert.ok(await second.locator("#shadow-save").isHidden());
    await preview();
    assert.equal(refreshWrites, 0);
    await second.route(api + "shadow", async route => {
      if (route.request().method() !== "POST") return route.continue();
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    });
    await second.locator("#shadow-save").click();
    await second.locator("#status[data-error=true]").waitFor();
    await second.unroute(api + "shadow");
    const saved = await (await second.request.get(api + "shadow")).json();
    const active = saved.head as Shadow;
    assert.ok(active.revision === 4 && active.recordId === privateWorkspace.recordId);
    assert.ok(!JSON.stringify(active).includes("fixture-private-note") && !leaked);
    const pending = await second.evaluate(() => Object.entries(localStorage).find(([k]) => k.endsWith(":pending"))?.[1]);
    assert.ok(pending && !pending.includes("fixture-private-note") && JSON.parse(pending).operationId === active.operationId);
    await second.locator("#shadow-check").click();
    await second.locator("#status").filter({ hasText: "Хувилбар 4." }).waitFor();
    assert.equal(refreshWrites, 2);
    assert.ok(!leaked && imports === 0);
    const bytes = await openShadow(key, vault.accountId, { ...privateWorkspace, keyEpoch: 1 }, active);
    const rows = new Map(readWorkspace(bytes));
    bytes.fill(0);
    const ledger = JSON.parse(rows.get("spend/data.json")!).data;
    assert.ok(ledger.expenses.filter((row: { note: string }) => row.note === "fixture-private-note").length === 1);
    assert.ok(ledger.bankTransactions.filter((row: { balance: number }) => row.balance === 3215.04).length === 1);
    const summary = JSON.parse(rows.get("spend/summary.json")!);
    assert.ok(summary.vaultWeekly && summary.vaultInbox[0] === await shadowDigest(sms));
    for (const [path, value] of readWorkspace(Uint8Array.from(sourceBytes))) {
      if (!["spend/data.json", "spend/summary.json"].includes(path)) assert.ok(rows.get(path) === value);
    }
    const downgrade = await sealShadow(key, vault.accountId, { ...workspace, keyEpoch: 1,
      operationId: crypto.randomUUID(), previous: await shadowDigest(active), revision: 5 }, Uint8Array.from(sourceBytes));
    assert.equal((await second.request.post(api + "shadow", { data: downgrade, headers: { Origin: app } })).status(), 409);
    assert.ok(sourceBytes.equals(await (await second.request.get(api + "shadow-source")).body()));
    hideInbox = true;
    await second.locator("#shadow-check").click();
    await second.locator("#status[data-error=true]").waitFor();
    assert.equal(await second.locator("#shadow-summary").textContent(), "");
    await second.locator("#vault-lock").click();
    assert.ok(await second.locator("#shadow-check").isHidden());
    hideInbox = false;
    const clean = await session();
    await inbox(clean);
    let sourceRequests = 0;
    clean.on("request", r => { if (r.url() === api + "shadow-source") sourceRequests++; });
    await clean.locator('#vault-restore input[name="recovery"]').fill(recovery);
    await clean.locator("#vault-restore button").click();
    await clean.locator("#shadow-check").click();
    await clean.locator("#status").filter({ hasText: "Хувилбар 4." }).waitFor();
    assert.equal(sourceRequests, 0);
    assert.ok(await clean.evaluate(() => !JSON.stringify(localStorage).includes("fixture-private-note")));
    assert.equal((await (await clean.request.get(api + "shadow")).json()).head.operationId, active.operationId);
    console.log("PASS encrypted expense, simulated SMS, report, retry, missing receipt rejection, downgrade denial and clean recovery.");
  } finally { key.fill(0); }
}
try { await run(); } finally { await browser.close(); }
