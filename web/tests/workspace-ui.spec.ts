import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { toCrossJSON } from "seroval";
import { createDefaultSettings } from "../src/modules/savings/lib/defaults";

test.use({ hasTouch: true });

test.beforeEach(async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("/subscriptions/lib/fx.functions")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
});

test("workspace navigation, keyboard search, direct expense entry and mobile menu", async ({ page }) => {
  await page.setViewportSize({ width: 2240, height: 1177 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.locator(".v2-app")).toHaveClass(/sidebar-collapsed/);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.locator("aside").getByText("Personal", { exact: true })).toHaveCount(0);
  await expect(page.locator("aside").getByRole("link", { name: /^(Notes|Korean|Watchlist|Fasting)$/ })).toHaveCount(0);
  await expect(page.locator("aside").getByRole("link", { name: "Gaming" })).toBeVisible();
  await page.locator("aside").getByRole("link", { name: "AI", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "AI", exact: true }).getByRole("link", { name: "Savings", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("combobox", { name: "Search destinations" }).fill("notes");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("navigation", { name: "Your spaces", exact: true }).getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add expense" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.screenshot({ path: "/tmp/agent-browser/workspace-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Mobile primary" }).getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("dialog", { name: "Your spaces" })).toBeVisible();
  await page.getByRole("dialog").getByRole("link", { name: "Gaming", exact: true }).click();
  await expect(page).toHaveURL(/\/gaming$/);
  await expect(page.getByRole("heading", { name: "Rise of Kingdoms" })).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/workspace-mobile.png", fullPage: true });
});

test("page search ranks direct destinations and opens them from keyboard and touch", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeEnabled();
  const search = page.getByRole("button", { name: "Search your spaces" });
  const dialog = page.getByRole("dialog", { name: "Jump to a page" });
  const query = dialog.getByRole("combobox", { name: "Search destinations" });
  const results = dialog.getByRole("option");

  await page.keyboard.press("Control+k");
  await expect(query).toBeFocused();
  await query.fill("transactions");
  await expect(results.first()).toHaveAttribute("href", "/spend/transactions");
  await query.press("Enter");
  await expect(page).toHaveURL(/\/spend\/transactions$/);
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();

  await page.keyboard.press("Control+k");
  await query.fill("payday");
  await expect(results.first()).toHaveAttribute("href", "/spend/salary-logs");
  await expect(results.first()).toHaveAttribute("aria-selected", "true");
  await query.press("ArrowDown");
  await expect(results.nth(1)).toHaveAttribute("href", "/ai/savings");
  await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(query).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/spend\/salary-logs$/);
  await expect(page.getByRole("heading", { name: "Salary Logs", exact: true })).toBeVisible();

  await search.click();
  await query.fill("xyzzy");
  await expect(dialog.getByRole("status")).toHaveText("No pages found.");
  await query.press("Enter");
  await expect(dialog).toBeVisible();
  await query.press("Escape");
  await expect(search).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await search.tap();
  await expect(query).toBeEmpty();
  await query.fill("schedule heater");
  await results.first().tap();
  await expect(page).toHaveURL(/\/status\/electric-heater-schedule$/);
  await expect(page.getByRole("navigation", { name: "Utility", exact: true }).getByRole("link", { name: "Heater" })).toHaveAttribute("aria-current", "page");
});

test("spending export downloads a backup and keeps feedback above mobile navigation", async ({ page }) => {
  const hydrationErrors: string[] = [];
  page.on("pageerror", error => hydrationErrors.push(error.message));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/spend/settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export data" }).tap(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^spendly-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(await readFile((await download.path())!, "utf8"))).toHaveProperty("expenses");
  const feedback = page.locator("[data-sonner-toast]").filter({ hasText: "Spending backup download started" });
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveCSS("transition-duration", "0s");
  const background = () => feedback.evaluate(node => getComputedStyle(node).backgroundColor);
  const darkBackground = await background();
  await page.getByRole("button", { name: "Use light theme" }).tap();
  expect(await background()).not.toBe(darkBackground);
  const toastBox = (await feedback.boundingBox())!;
  const navBox = (await page.getByRole("navigation", { name: "Mobile primary" }).boundingBox())!;
  expect(toastBox.x).toBeGreaterThanOrEqual(0);
  expect(toastBox.x + toastBox.width).toBeLessThanOrEqual(320);
  expect(toastBox.y + toastBox.height).toBeLessThan(navBox.y);
  const dismiss = feedback.getByRole("button", { name: "Dismiss notification" });
  await expect(dismiss).toHaveCSS("width", "44px");
  await dismiss.tap();
  await expect(feedback).toHaveCount(0);
  await page.evaluate(() => {
    URL.createObjectURL = () => { throw new Error("Download blocked"); };
  });
  await page.getByRole("button", { name: "Export data" }).tap();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn’t export the spending backup" })).toBeVisible();
  await expect(feedback).toHaveCount(0);
  expect(hydrationErrors).toEqual([]);
});

test("savings copies the account number and exports files with cloud and local feedback", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const accountNumber = "1234567890";
  const file = { pathname: "exports/projection.png", url: "exports/projection.png" };
  let pngUploaded = false;
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    let result: unknown;
    if (name.includes("loadPlannerStateFromBlob")) {
      result = { ok: true, envelope: { updatedAt: "2026-11-20T00:00:00.000Z", settings: { ...createDefaultSettings(), accountNumber } } };
    } else if (name.includes("listBlobFiles")) {
      result = { ok: true, files: pngUploaded ? [file] : [] };
    } else if (name.includes("uploadBlobFile") && !pngUploaded) {
      const data = route.request().postDataBuffer()!;
      expect(data.includes(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
      pngUploaded = true;
      result = { ok: true, blob: file };
    } else if (name.includes("uploadBlobFile") || name.includes("uploadJsonSnapshot")) {
      await route.abort();
      return;
    } else {
      await route.fallback();
      return;
    }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });

  await page.goto("/savings/retirement");
  await expect(page.getByText(accountNumber, { exact: true })).toBeVisible();
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  await copy.click();
  await expect(page.getByText("Account number copied to clipboard", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(accountNumber);
  await page.getByRole("tab", { name: "Files" }).click();
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
  await page.getByRole("button", { name: "Export PNG" }).click();
  await expect(page.getByText("PNG saved to cloud", { exact: true })).toBeVisible();
  await expect(page.getByText(file.pathname, { exact: true })).toBeVisible();

  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export PDF" }).click(),
  ]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  expect((await readFile((await pdf.path())!)).subarray(0, 4).toString()).toBe("%PDF");
  await expect(page.getByText("Cloud save failed. PDF download started.", { exact: true })).toBeVisible();

  const [snapshot] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save snapshot" }).click(),
  ]);
  expect(snapshot.suggestedFilename()).toMatch(/^snapshot-real-balance-.*\.json$/);
  expect(JSON.parse(await readFile((await snapshot.path())!, "utf8")).settings.accountNumber).toBe(accountNumber);
  await expect(page.getByText("Cloud save failed. Snapshot download started.", { exact: true })).toBeVisible();
});
