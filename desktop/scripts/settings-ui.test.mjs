import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
test("settings connection, secrets, unsaved preferences, and update controls", async () => {
  const server = http.createServer((request, response) => {
    const names = { "/": "index.html", "/styles.css": "styles.css", "/settings.js": "settings.js", "/icon.png": "icon.png" };
    const name = names[request.url];
    if (!name) { response.writeHead(404); response.end(); return; }
    response.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".png") ? "image/png" : "text/html");
    response.end(fs.readFileSync(path.join(directory, "ui", name)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 620, height: 780 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.calls = [];
      window.fixture = {
        preferences: { server: "https://example.test", connected: false, heaterAlerts: true, expenseAlerts: true, changeAlerts: true, startWithWindows: false },
        heater: null, syncStatus: "Waiting to connect", realtimeStatus: "Disconnected", lastSync: null,
        notificationError: null, version: "1.0.0", updates: { status: "Add a GitHub token", hasToken: false, availableVersion: null },
      };
      window.__TAURI__ = { core: { invoke: async (command, arguments_) => {
        window.calls.push({ command, arguments_ });
        if (command === "get_state") return structuredClone(window.fixture);
        if (command === "save_settings") {
          if (arguments_.secret === "wrong-test") throw "Mobile secret rejected · reconnect in desktop settings.";
          window.fixture.preferences = arguments_.preferences;
          window.fixture.syncStatus = "Connected"; window.fixture.realtimeStatus = "Live";
          window.fixture.lastSync = Date.now();
          window.fixture.heater = { on: false, active: true, label: "Heater scheduled OFF · ON in 20 min", nextAt: Date.now() + 1_200_000 };
        }
        if (command === "disconnect") { window.fixture.preferences.connected = false; window.fixture.heater = null; }
        if (command === "save_update_token") { window.fixture.updates = { status: "Life 1.0.1 is ready to install", hasToken: true, availableVersion: "1.0.1" }; }
        if (command === "forget_update_token") { window.fixture.updates = { status: "Updates disconnected", hasToken: false, availableVersion: null }; }
      } } };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator("#connection-badge").filter({ hasText: "Not connected" }).waitFor();
    assert.equal(await page.locator("#check-updates").isDisabled(), true);
    await page.locator("#secret").fill("fixture-mobile-secret");
    await page.locator("#startWithWindows").check();
    await page.locator("#save").click();
    await page.locator("#connection-badge").filter({ hasText: /^Connected$/ }).waitFor();
    assert.equal(await page.locator("#secret").inputValue(), "");
    assert.equal(await page.locator("#startWithWindows").isChecked(), true);
    const saved = await page.evaluate(() => window.calls.find((call) => call.command === "save_settings"));
    assert.equal(saved.arguments_.preferences.startWithWindows, true);
    assert.equal(saved.arguments_.preferences.heaterAlerts, true);
    await page.locator("#heaterAlerts").uncheck();
    await page.waitForTimeout(5100);
    assert.equal(await page.locator("#heaterAlerts").isChecked(), false, "Local status refresh must preserve unsaved edits");
    await page.locator("#secret").fill("wrong-test");
    await page.locator("#save").click();
    await page.locator("#message").filter({ hasText: "Mobile secret rejected" }).waitFor();
    assert.equal(await page.locator("#secret").inputValue(), "wrong-test");
    assert.equal(await page.locator("#connection-badge").textContent(), "Connected");
    await page.locator("#secret").fill("");
    await page.locator("#update-token").fill("fixture-read-only-token");
    await page.locator("#save-token").click();
    await page.locator("#install-update").waitFor({ state: "visible" });
    assert.equal(await page.locator("#update-token").inputValue(), "");
    assert.equal(await page.locator("#check-updates").isDisabled(), false);
    await page.locator("#install-update").click();
    await page.locator("#message").filter({ hasText: "Installing update" }).waitFor();
    assert.equal(await page.evaluate(() => window.calls.filter((call) => call.command === "install_update").length), 1);
    fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
    await page.screenshot({ path: path.join(directory, "dist/settings-preview.png"), fullPage: true });
    await page.locator("#forget-token").click();
    await page.locator("#install-update").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#check-updates").isDisabled(), true);
    await page.locator("#disconnect").click();
    await page.locator("#connection-badge").filter({ hasText: "Not connected" }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await new Promise((resolve) => server.close(resolve)); }
});
