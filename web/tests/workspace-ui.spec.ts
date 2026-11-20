import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { toCrossJSON } from "seroval";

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
    else if (name.includes("/subscriptions/lib/fx.functions")) result = { version: 1, updatedAt: "", bills: [], payments: [] };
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
  await expect(results.nth(1)).toHaveAttribute("href", "/savings/plan");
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
