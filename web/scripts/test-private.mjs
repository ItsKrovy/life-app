// Run only in the loopback-only synthetic test sandbox, after build-private.
import { chromium } from "@playwright/test";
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
const requests = [];
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  requests.push(req.method + " " + path);
  res.setHeader("Cache-Control", "no-store");
  if (path === "/workspace") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    return res.end(workspacePage);
  }
  if (["/life-private/frame.html", "/life-private/workspace.js", "/life-private/workspace.css"].includes(path)) {
    res.setHeader("Content-Type", path.endsWith("html") ? "text/html" : path.endsWith("css") ? "text/css" : "text/javascript");
    return res.end(await readFile("public" + path));
  }
  res.setHeader("Content-Type", "application/json");
  if (req.method === "POST") {
    assert.equal(path, "/api/security-v2/shadow");
    let text = "";
    for await (const part of req) text += part;
    assert.ok(!text.includes("Synthetic purchase") && !text.includes(password) && !text.includes(secret));
    const next = JSON.parse(text);
    assert.equal(next.previous, await shadowDigest(head));
    assert.equal(next.revision, head.revision + 1);
    head = next;
    return res.end(JSON.stringify({ digest: await shadowDigest(head), revision: head.revision }));
  }
  const data = {
    "/api/security-v2/status": { encryptedOnly: true, vaultEnabled: true, salt: encodeBase64Url(salt) },
    "/api/security-v2/vault": { vault, salt: encodeBase64Url(salt) },
    "/api/security-v2/devices": [{ current: true, server_time: new Date().toISOString(),
      manage_until: new Date(Date.now() + 290000).toISOString(), access_until: new Date(Date.now() + 600000).toISOString() }],
    "/api/security-v2/vault-state": { privateOnly: true, realtime: null },
    "/api/security-v2/shadow": { privateOnly: true, head },
    "/api/security-v2/shadow-sms": { records: [], next: null },
  }[path];
  if (!data) res.statusCode = 404;
  res.end(JSON.stringify(data ?? {}));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 950 } });
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on("pageerror", e => { errors.push(e.message); console.log("Error", e.stack?.slice(0, 450)); });
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text().slice(0, 140)); });
  await page.goto("http://127.0.0.1:" + server.address().port + "/workspace");
  const frame = page.frameLocator("iframe");
  const unlock = async () => {
    await page.locator("#password").fill(password);
    await page.locator("#secret").fill(secret);
    await page.locator("#enter").click();
    await frame.locator("#main-content").waitFor();
  };
  await unlock();
  await frame.getByText("Synthetic purchase", { exact: true }).first().waitFor();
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
  assert.equal(requests.filter(request => request.startsWith("POST")).length, 2);
  assert.ok(requests.every(request => !/kotlin|_serverFn|shadow-source/u.test(request)));
  assert.deepEqual(errors, []);
  console.log("Encrypted workspace unlock, save, lock, reopen and navigation passed.");
} finally {
  await browser.close();
  server.close();
  key.fill(0);
}
