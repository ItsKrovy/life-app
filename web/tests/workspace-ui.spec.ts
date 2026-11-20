import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { toCrossJSON } from "seroval";

test("workspace navigation, keyboard search, direct expense entry and mobile menu", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadJsonBlob") && (decodeURIComponent(route.request().url()).includes("movies/data.json") || route.request().postData()?.includes("movies/data.json"))) {
      const updatedAt = "2026-10-01T00:00:00.000Z";
      result = { ok: true, envelope: { updatedAt, data: { updatedAt, items: [{ id: 7, mediaType: "movie", title: "Fixture watchlist title", status: "planning" }] } } };
    } else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("/subscriptions/lib/fx.functions")) result = { version: 1, updatedAt: "", bills: [], payments: [] };
    else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.setViewportSize({ width: 2240, height: 1177 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Today." })).toBeVisible();
  await expect(page.getByRole("link", { name: /Fixture watchlist title/ })).toHaveAttribute("href", "/movies");
  const nav = page.getByRole("navigation", { name: "Primary workspaces" });
  await expect(nav.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  const timeline = page.getByRole("slider", { name: "Explore time of day" });
  await expect(timeline).toBeEnabled();
  await timeline.press("End");
  await expect(timeline).toHaveAttribute("aria-valuetext", "24:00");
  await page.getByRole("button", { name: "Now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Now", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("textbox", { name: "Search destinations" }).fill("notes");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await nav.getByRole("link", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add expense" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.screenshot({ path: "/tmp/agent-browser/workspace-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByRole("button", { name: "Index" }).click();
  await expect(page.getByRole("dialog", { name: "Your spaces" })).toBeVisible();
  await page.getByRole("dialog").getByRole("link", { name: "Gaming", exact: true }).click();
  await expect(page).toHaveURL(/\/gaming$/);
  await expect(page.getByRole("heading", { name: "Rise of Kingdoms" })).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/workspace-mobile.png", fullPage: true });
});
