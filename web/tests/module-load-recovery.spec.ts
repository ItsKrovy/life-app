import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { toCrossJSON } from "seroval";

async function openHub(page: Page, context: BrowserContext) {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102",
    httpOnly: true,
  }]);
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    const service = { configured: false, connected: false };
    let result: unknown;
    if (name.includes("/subscriptions/lib/fx.functions")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else if (!name.includes("/lib/blob.functions")) return route.continue();
    else if (name.includes("getStorageStatus")) result = { blob: service, supabase: service, coordinator: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else return route.continue();
    await route.fulfill({
      contentType: "application/json",
      headers: { "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });
  await page.goto("/");
  await expect(page.locator(".v2-home")).toBeVisible();
  // The SSR page is visible before React hydrates its links. Wait for a
  // client-only health result before testing client-side route navigation.
  await expect(page.getByRole("button", { name: "Blob: Тохируулаагүй Supabase: Тохируулаагүй Coordinator: Тохируулаагүй", exact: true })).toBeVisible();
}

async function injectPageLoader(page: Page, body: string) {
  await page.route("**/src/routes/_hub/**", async route => {
    const url = new URL(route.request().url());
    if (!decodeURIComponent(url.pathname).endsWith("/routes/_hub/$module/index.tsx") || url.searchParams.has("tsr-split")) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nRoute.options.beforeLoad = async () => { ${body} };\n` });
  });
}

test("reload recovers a failed lazy page import without clearing cached edits", async ({ page, context }) => {
  // Dev mode keeps route components eager. Add a lazy import to the real page
  // loader so Chromium records an actual rejected module fetch in its module map.
  await injectPageLoader(page, 'await (window.__lifeLazyPage ??= import("/__test-missing-module.js"));');
  let moduleRequests = 0;
  let moduleAvailable = false;
  await page.route("**/__test-missing-module.js", async route => {
    moduleRequests++;
    await route.fulfill(!moduleAvailable
      ? { status: 404, contentType: "text/plain", body: "Module temporarily unavailable" }
      : { contentType: "text/javascript", body: "export {};" });
  });
  await openHub(page, context);
  const pendingEdit = JSON.stringify({ text: "Keep this unsynced edit.", pending: true });
  await page.evaluate(value => localStorage.setItem("life:test-pending-edit", value), pendingEdit);

  await page.getByRole("navigation", { name: "Таны хэсгүүд" }).getByRole("link", { name: "Тоглоом", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Хуудсыг ачаалж чадсангүй", exact: true })).toBeVisible();
  expect(moduleRequests).toBe(1);
  await expect(page.getByRole("button", { name: "Дахин оролдох", exact: true })).toHaveCount(0);
  moduleAvailable = true;
  await Promise.all([
    page.waitForEvent("request", request => request.isNavigationRequest() && request.frame() === page.mainFrame()),
    page.getByRole("button", { name: "Дахин ачаалах", exact: true }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "Rise of Kingdoms", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/gaming$/);
  expect(moduleRequests).toBe(2);
  expect(await page.evaluate(() => localStorage.getItem("life:test-pending-edit"))).toBe(pendingEdit);
});

test("ordinary page errors retry the route without reloading the app", async ({ page, context }) => {
  await injectPageLoader(page, 'if (!window.__lifeRetryReady) throw new Error("Fixture page data could not load.");');
  await openHub(page, context);
  let documentRequests = 0;
  page.on("request", request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequests++;
  });
  await page.getByRole("navigation", { name: "Таны хэсгүүд" }).getByRole("link", { name: "Тоглоом", exact: true }).click();
  await expect(page.getByRole("button", { name: "Дахин оролдох", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Дахин ачаалах", exact: true })).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { __lifeRetryReady: true }));
  await page.getByRole("button", { name: "Дахин оролдох", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Rise of Kingdoms", exact: true })).toBeVisible();
  expect(documentRequests).toBe(0);
});
