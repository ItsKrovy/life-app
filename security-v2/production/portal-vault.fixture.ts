import assert from "node:assert/strict";
import type { Page } from "playwright";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey, unwrapVaultKey } from "../vault.ts";
import type { VaultRecord } from "./portal-vault.ts";

// Run on the isolated HTTPS issuer with an authenticated, freshly recovered
// synthetic account. Verify key continuity independently of the portal UI.
export async function exerciseVault(page: Page, password: string, secret: string, recovery: string,
  afterCreate: (record: VaultRecord) => Promise<void>) {
  const click = (selector: string) => page.locator(selector).click();
  const fill = async (form: string, values: Record<string, string>) => {
    for (const [name, value] of Object.entries(values)) {
      await page.locator("#" + form + " input[name=" + name + "]").fill(value);
    }
  };
  const visible = async (selector: string) => { await page.locator(selector).waitFor(); };
  const signIn = async (password: string, key: string) => {
    await fill("login", { password, key });
    await click("#submit");
    await page.locator("#devices .current").waitFor({ state: "attached" });
  };
  const read = async () => {
    const response = await page.request.get(new URL("/api/web/vault", page.url()).href);
    assert.equal(response.status(), 200);
    const { vault, salt } = await response.json() as { vault: VaultRecord; salt: string };
    assert.ok(vault && !("verifier" in vault));
    return { vault, salt: decodeBase64Url(salt) };
  };
  const unlock = async (password: string, secret: string, revision: number) => {
    const { vault, salt } = await read();
    assert.equal(vault.revision, revision);
    const keys = await deriveAccountKeys(password, secret, salt);
    try {
      return await unwrapVaultKey(keys.unlock, { purpose: "vault-key", accountId: vault.accountId,
        recordId: "credential", keyEpoch: 1, revision }, vault.wrappedKey);
    } finally { keys.authentication.fill(0); keys.unlock.fill(0); }
  };
  await page.reload();
  await visible("#devices .current");
  await page.setViewportSize({ width: 360, height: 760 });
  await click("#vault-tab");
  await click("#vault-generate");
  await visible("#vault-generated:not(:empty)");
  const vaultRecovery = await page.locator("#vault-generated").innerText();
  assert.ok(vaultRecovery.startsWith("LV1-"));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  let sentSecret = false;
  page.on("request", request => {
    const text = request.postData() ?? "";
    if (text.includes(vaultRecovery) || text.includes(vaultRecovery.slice(4)) || text.includes(secret)) sentSecret = true;
  });
  await fill("vault-create", { password, key: secret, confirmation: "incorrect" });
  await click("#vault-create .primary");
  await visible("#status[data-error=true]");
  await fill("vault-create", { confirmation: vaultRecovery });
  await click("#vault-create .primary");
  await visible("#vault-unlock");
  assert.equal(await page.locator("#vault-generated").textContent(), "");
  await afterCreate((await read()).vault);
  const initial = await unlock(password, secret, 1);
  const check = async (password: string, key: string, revision: number) => {
    const actual = await unlock(password, key, revision);
    try { assert.ok(initial.every((b, i) => actual[i] === b)); } finally { actual.fill(0); }
  };
  await fill("vault-restore", { recovery: "LV1-" + recovery });
  await click("#vault-restore button");
  await visible("#status[data-error=true]");
  assert.equal(await page.locator("#vault-lock").isVisible(), false);
  await fill("vault-restore", { recovery: vaultRecovery });
  await click("#vault-restore button");
  await visible("#vault-lock");
  await page.keyboard.press("Enter");
  await visible("#vault-unlock");
  await fill("vault-unlock", { password, key: secret });
  await click("#vault-unlock .primary");
  await visible("#vault-lock");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await visible("#vault-unlock");

  const next = generateSecretKey();
  await click('[aria-controls="password-panel"]');
  await click("#show-change");
  await fill("replace", { current: password, key: secret, password: password + " changed",
    confirm: password + " changed", nextKey: next });
  await click("#replace .primary");
  await signIn(password + " changed", next);
  await check(password + " changed", next, 2);
  await click("#logout");
  await visible("#login");
  // Discard page memory and session cookies before attempting recovery.
  await page.context().clearCookies();
  await page.reload();
  await click("#show-recovery");
  await click("#make-secret");
  const restored = await page.locator("#next-secret").innerText();
  await page.locator("#replace input[name=savedSecret]").check();
  await fill("replace", { recovery, password: password + " reset", confirm: password + " reset" });
  await click("#make-recovery");
  const accountRecovery = await page.locator("#next-recovery").innerText();
  await page.locator("#replace input[name=saved]").check();
  await click("#replace .primary");
  await page.locator("#status[data-error=true]").filter({ hasText: "LV1-" }).waitFor();
  await fill("replace", { vaultRecovery });
  await click("#replace .primary");
  await signIn(password + " reset", restored);
  await check(password + " reset", restored, 3);
  initial.fill(0);
  assert.ok(!sentSecret);
  await click("#vault-tab");
  await fill("vault-restore", { recovery: vaultRecovery });
  await click("#vault-restore button");
  await visible("#vault-lock");
  await page.clock.fastForward(301_000);
  await visible("#restricted");
  assert.equal(await page.locator("#vault-lock").isVisible(), false);
  return { password: password + " reset", secret: restored, accountRecovery, vaultRecovery };
}
