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
        shortcut: { binding: null, active: false, error: null },
        remote: { enabled: false, name: "Office PC", status: "Disabled", secondsRemaining: null },
      };
      window.__TAURI__ = { core: { invoke: async (command, arguments_) => {
        window.calls.push({ command, arguments_ });
        if (command === "get_state") return structuredClone(window.fixture);
        if (command === "unlock_vault") {
          if (arguments_.password === "incorrect") throw "Vault unlock failed";
          window.fixture.vaultUnlocked = true;
        }
        if (command === "resume_vault" && window.fixture.remembered) window.fixture.vaultUnlocked = true;
        if (command === "lock_vault") window.fixture.vaultUnlocked = window.fixture.remembered = false;
        if (command === "save_remote_settings") window.fixture.remote = { enabled: arguments_.enabled, name: arguments_.name, status: arguments_.enabled ? "Ready" : "Disabled", secondsRemaining: null };
        if (command === "cancel_remote_shutdown") window.fixture.remote.secondsRemaining = null;
        if (command === "save_shortcut") {
          if (arguments_.binding === "Ctrl+Alt+F12") throw "Windows could not register this shortcut. Your previous shortcut is unchanged.";
          window.fixture.shortcut = { binding: arguments_.binding || null, active: !!arguments_.binding, error: null };
        }
        if (command === "save_settings") {
          if (arguments_.secret === "wrong-test") throw "Mobile secret rejected · reconnect in desktop settings.";
          if (arguments_.enrollment.deviceCode === "rejected-code") throw "Tauri approval rejected [login/finish]";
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
    await page.locator("#connection-badge").filter({ hasText: "Холбогдоогүй" }).waitFor();
    assert.equal(await page.locator("#check-updates").isDisabled(), true);
    // Shortcuts work independently of the notification connection.
    await page.locator("#record-shortcut").click();
    // Playwright's key-name table stops at F12; send higher keys through Chromium.
    const keyboard = await page.context().newCDPSession(page);
    async function highFunctionKey(number, modifiers = 0) {
      const key = { key: `F${number}`, code: `F${number}`, windowsVirtualKeyCode: 111 + number, modifiers };
      await keyboard.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
      await keyboard.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    }
    await highFunctionKey(16);
    assert.equal(await page.locator("#shortcut").inputValue(), "F16");
    await page.locator("#save-shortcut").click();
    await page.locator("#shortcut-status").filter({ hasText: "Идэвхтэй: F16" }).waitFor();
    assert.equal(await page.locator("#connection-badge").textContent(), "Холбогдоогүй");
    for (const key of ["Control+Alt+Shift+KeyL", "Control+F13", "F14", "F15", "Tab", "Escape", "NumpadAdd", "Semicolon"]) {
      await page.locator("#record-shortcut").click();
      const high = key.match(/F(1[3-9]|2[0-4])$/);
      if (high) await highFunctionKey(Number(high[1]), key.includes("Control") ? 2 : 0);
      else await page.keyboard.press(key);
      const expected = key.replace("Control", "Ctrl");
      assert.equal(await page.locator("#shortcut").inputValue(), expected);
      assert.equal(await page.locator("#record-shortcut").getAttribute("aria-pressed"), "false");
    }
    await page.locator("#shortcut").fill("Ctrl+Alt+F12");
    await page.locator("#save-shortcut").click();
    await page.locator("#message").filter({ hasText: "Windows could not register" }).waitFor();
    assert.equal(await page.locator("#shortcut-status").textContent(), "Идэвхтэй: F16");
    assert.equal(await page.locator("#shortcut").inputValue(), "Ctrl+Alt+F12");
    await page.locator("#record-shortcut").click();
    await page.locator("#record-shortcut").click();
    assert.equal(await page.locator("#shortcut").inputValue(), "Ctrl+Alt+F12", "Canceling must keep the draft");
    await page.locator("#secret").fill("fixture-mobile-secret");
    await page.locator("#startWithWindows").check();
    await page.locator("#save").click();
    await page.locator("#connection-badge").filter({ hasText: /^Холбогдсон$/ }).waitFor();
    assert.equal(await page.locator("#secret").inputValue(), "");
    assert.equal(await page.locator("#startWithWindows").isChecked(), true);
    const saved = await page.evaluate(() => window.calls.find((call) => call.command === "save_settings"));
    assert.equal(saved.arguments_.preferences.startWithWindows, true);
    assert.equal(saved.arguments_.preferences.heaterAlerts, true);
    await page.locator("#remote-name").fill("Home PC");
    await page.locator("#enable-remote").click();
    await page.locator("#remote-status").filter({ hasText: "Ready" }).waitFor();
    const registration = await page.evaluate(() => window.calls.find(call => call.command === "save_remote_settings"));
    assert.deepEqual(registration.arguments_, { enabled: true, name: "Home PC" });
    await page.evaluate(() => { window.fixture.remote.secondsRemaining = 25; });
    await page.locator("#cancel-shutdown").waitFor({ state: "visible" });
    assert.match(await page.locator("#remote-status").textContent(), /25 секунд/);
    await page.locator("#cancel-shutdown").click();
    await page.locator("#cancel-shutdown").waitFor({ state: "hidden" });
    await page.locator("#remote-name").fill("Unsent PC name");
    await page.waitForTimeout(1100);
    assert.equal(await page.locator("#remote-name").inputValue(), "Unsent PC name");
    await page.locator("#disable-remote").click();
    await page.locator("#remote-status").filter({ hasText: "Disabled" }).waitFor();
    await page.locator("#heaterAlerts").uncheck();
    await page.waitForTimeout(5100);
    assert.equal(await page.locator("#heaterAlerts").isChecked(), false, "Local status refresh must preserve unsaved edits");
    assert.equal(await page.locator("#shortcut").inputValue(), "Ctrl+Alt+F12", "Local status refresh must preserve the shortcut draft");
    await page.locator("#clear-shortcut").click();
    await page.locator("#shortcut-status").filter({ hasText: "Товчны хослол тохируулаагүй." }).waitFor();
    assert.equal(await page.locator("#shortcut").inputValue(), "");
    await page.locator("#secret").fill("wrong-test");
    await page.locator("#save").click();
    await page.locator("#message").filter({ hasText: "Mobile secret rejected" }).waitFor();
    assert.equal(await page.locator("#secret").inputValue(), "wrong-test");
    assert.equal(await page.locator("#connection-badge").textContent(), "Холбогдсон");
    await page.locator("#secret").fill("");
    await page.locator("#update-token").fill("fixture-read-only-token");
    await page.locator("#save-token").click();
    await page.locator("#install-update").waitFor({ state: "visible" });
    assert.equal(await page.locator("#update-token").inputValue(), "");
    assert.equal(await page.locator("#check-updates").isDisabled(), false);
    await page.locator("#install-update").click();
    await page.locator("#message").filter({ hasText: "Шинэчлэлийг суулгах" }).waitFor();
    assert.equal(await page.evaluate(() => window.calls.filter((call) => call.command === "install_update").length), 1);
    fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
    await page.screenshot({ path: path.join(directory, "dist/settings-preview.png"), fullPage: true });
    await page.locator("#forget-token").click();
    await page.locator("#install-update").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#check-updates").isDisabled(), true);
    await page.locator("#disconnect").click();
    await page.locator("#connection-badge").filter({ hasText: "Холбогдоогүй" }).waitFor();
    await page.evaluate(() => { window.fixture.securityV2 = true; });
    await page.locator("#security-credential").waitFor();
    await page.locator("#security-password").fill("  synthetic password  ");
    await page.locator("#security-key").fill("LA1-01234-56789-ABCDE-F0123-45678-9ABCD-EF012-34567");
    await page.locator("#security-device").fill("  rejected-code  ");
    await page.locator("#save").click();
    await page.locator("#message").filter({ hasText: "Tauri approval rejected [login/finish]" }).waitFor();
    const enrollment = await page.evaluate(() => window.calls.filter(call => call.command === "save_settings").at(-1).arguments_.enrollment);
    assert.deepEqual(enrollment, {
      password: "  synthetic password  ",
      secretKey: "LA1-01234-56789-ABCDE-F0123-45678-9ABCD-EF012-34567",
      deviceCode: "rejected-code",
    });
    for (const id of ["security-password", "security-key", "security-device"]) {
      assert.equal(await page.locator("#" + id).inputValue(), "");
    }
    assert.equal(await page.locator("#vault").isVisible(), false);
    await page.evaluate(() => { window.fixture.preferences.connected = true; });
    await page.locator("#connection-badge").filter({ hasText: /^Холбогдсон$/ }).waitFor();
    assert.equal(await page.locator("#vault").isVisible(), false, "Ordinary sign-in must not enable pilot vault controls");
    await page.evaluate(() => { window.fixture.vaultUnlocked = false; });
    await page.locator("#vault-password").fill("incorrect");
    await page.locator("#vault-secret").fill("synthetic key");
    await page.locator("#vault-unlock").click();
    await page.locator("#vault-error").filter({ hasText: "Vault unlock failed" }).waitFor();
    for (const id of ["vault-password", "vault-secret"]) assert.equal(await page.locator("#" + id).inputValue(), "");
    await page.locator("#vault-password").fill("  synthetic password  ");
    await page.locator("#vault-secret").fill("synthetic key");
    await page.locator("#vault-unlock").click();
    await page.locator("#vault-lock").waitFor();
    const unlocked = await page.evaluate(() => window.calls.filter(call => call.command === "unlock_vault").at(-1).arguments_);
    assert.deepEqual(unlocked, { password: "  synthetic password  ", secretKey: "synthetic key", recovery: "" });
    await page.locator("#vault-lock").click();
    await page.locator("#vault-password").fill("discard on mode change");
    await page.locator("#vault-recover").check();
    await page.locator("#vault-recovery").fill("LV1-synthetic");
    await page.locator("#vault-unlock").click();
    await page.locator("#vault-lock").waitFor();
    const recovered = await page.evaluate(() => window.calls.filter(call => call.command === "unlock_vault").at(-1).arguments_);
    assert.deepEqual(recovered, { password: "", secretKey: "", recovery: "LV1-synthetic" });
    assert.equal(await page.locator("#vault-recovery").inputValue(), "");
    await page.evaluate(() => {
      window.fixture.encryptedOnly = true;
      window.fixture.overview = { revision: 2, count: 1, lastMnt: 1.25 };
      window.fixture.heater = { label: "Fixture heater" };
    });
    await page.locator("#private-summary").filter({ hasText: "1.25 ₮" }).waitFor();
    assert.equal(await page.locator("#heater-status").textContent(), "Fixture heater");
    await page.locator("#vault-lock").click();
    await page.locator("#vault-form").waitFor();
    assert.equal(await page.locator("#private-summary").textContent(), "");
    assert.doesNotMatch(await page.locator("#heater-status").textContent(), /Fixture/);
    await page.locator("#vault-recovery").fill("discard on blur");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    assert.equal(await page.locator("#vault-recovery").inputValue(), "");
    await page.evaluate(() => {
      window.fixture.remembered = true;
      window.dispatchEvent(new Event("focus"));
    });
    await page.locator("#private-summary").filter({ hasText: "1.25 ₮" }).waitFor();
    await page.locator("#vault-lock").click();
    await page.locator("#vault-form").waitFor();
    const previous = await page.evaluate(() => window.calls.filter(c => c.command === "resume_vault").length);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(count => window.calls.filter(c => c.command === "resume_vault").length > count, previous);
    assert.equal(await page.locator("#private-summary").textContent(), "");
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await new Promise((resolve) => server.close(resolve)); }
});
