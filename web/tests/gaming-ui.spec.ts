import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { GamingData } from "../src/modules/gaming/lib/types";

async function mockPlanner(page: Page, context: BrowserContext, initial?: GamingData) {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  const state = { cloud: initial, saves: 0 };
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) return route.continue();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname: string; value?: GamingData } } : undefined;
    const gaming = request?.data?.pathname === "gaming/data.json";
    const service = { connected: true, configured: true };
    let result: unknown;
    if (name.includes("getStorageStatus")) result = { coordinator: service, blob: service, supabase: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) {
      result = { ok: true, envelope: gaming && state.cloud ? { updatedAt: state.cloud.updatedAt, data: state.cloud } : null };
    } else if (name.includes("saveJsonBlob") && gaming) {
      state.saves++;
      state.cloud = request!.data.value!;
      result = { ok: true, updatedAt: state.cloud.updatedAt, value: state.cloud };
    } else return route.continue();
    await route.fulfill({ contentType: "application/json", headers: { "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  return state;
}

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("plan, reorder, time and annotate commander investments on one page", async ({ page, context }) => {
  const state = await mockPlanner(page, context);
  await page.clock.setFixedTime(new Date("2026-11-10T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Start investment" }).click();
  await page.getByRole("dialog").getByLabel("Commander name").fill("Sun Tzu");
  await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click();
  await page.getByLabel("Note for Sun Tzu").fill("Save sculptures for the last skill.");
  for (const name of ["Joan of Arc", "Custom commander"]) {
    await page.getByLabel("Add commander to queue").fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  const custom = page.getByRole("listitem").filter({ hasText: "Custom commander" });
  await custom.locator("summary").click();
  await custom.getByLabel("Note for Custom commander").fill("Pair with Joan.");
  await custom.getByRole("button", { name: "Move Custom commander up" }).click();
  await expect(page.getByRole("listitem").first()).toContainText("Custom commander");
  await expect.poll(() => state.cloud?.commanders.find(c => c.name === "Custom commander")?.note).toBe("Pair with Joan.");
  const beforeReload = state.saves;
  await page.reload();
  await expect(page.getByLabel("Note for Sun Tzu")).toHaveValue("Save sculptures for the last skill.");
  expect(state.saves).toBe(beforeReload);
  await page.clock.setFixedTime(new Date("2026-11-13T11:00:00Z"));
  await page.getByRole("button", { name: "Mark as maxed" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as maxed" }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await expect(completed.locator("summary")).toContainText("3d 2h");
  await completed.locator("summary").click();
  await page.getByLabel("Note for Sun Tzu").fill("Maxed before KvK.");
  await expect(custom).toContainText("Est. max");
  await page.getByRole("button", { name: "Start investment" }).click();
  await expect(page.getByLabel("Note for Custom commander")).toHaveValue("Pair with Joan.");
  await expect.poll(() => state.cloud?.commanders.find(c => c.name === "Sun Tzu")?.note).toBe("Maxed before KvK.");
  await expect(page).toHaveURL(/\/gaming$/);
  const beforeRefresh = state.saves;
  state.cloud = { ...state.cloud!, commanders: state.cloud!.commanders.map(c => c.name === "Custom commander" ? { ...c, note: "Updated on another device." } : c) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByLabel("Note for Custom commander")).toHaveValue("Updated on another device.");
  expect(state.saves).toBe(beforeRefresh);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "/tmp/agent-browser/gaming-desktop.png", fullPage: true });
});

test("remove an accidental active commander without starting or changing queued investments", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Added by mistake.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
      { id: "queued", name: "Joan of Arc", note: "Keep this plan.", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Remove Sun Tzu", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sun Tzu", exact: true })).toBeVisible();
  expect(state.saves).toBe(0);
  await page.getByRole("button", { name: "Remove Sun Tzu", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove commander", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sun Tzu", exact: true })).toHaveCount(0);
  await expect.poll(() => state.cloud?.commanders.map(c => c.id)).toEqual(["queued"]);
  expect(state.cloud?.commanders[0]).toMatchObject({ name: "Joan of Arc", note: "Keep this plan.", startedAt: null });
  const afterRemove = state.saves;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Joan of Arc", exact: true })).toBeVisible();
  expect(state.saves).toBe(afterRemove);
  await page.getByRole("button", { name: "Start investment", exact: true }).click();
  await expect(page.getByLabel("Note for Joan of Arc")).toHaveValue("Keep this plan.");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-12T09:00:00Z"));
});

test("correct active and completed start dates while preserving valid investment durations", async ({ page, context }) => {
  const originalStart = Date.parse("2026-11-10T08:59:12.345Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Keep my note.", startedAt: originalStart, maxedAt: null },
      { id: "queued", name: "Joan of Arc", note: "", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  const active = page.locator("article").filter({ has: page.getByRole("heading", { name: "Sun Tzu", exact: true }) });
  await expect(active).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/gaming-active-mobile.png", fullPage: true });
  await active.getByRole("button", { name: "Edit start date", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit start date for Sun Tzu" });
  await expect(editor.getByLabel("Start date", { exact: true })).toHaveValue("2026-11-10T16:59");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/gaming-start-date-mobile.png", fullPage: true });
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  expect(state.saves).toBe(0);
  await active.getByRole("button", { name: "Edit start date", exact: true }).click();
  await editor.getByLabel("Start date", { exact: true }).fill("");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor.getByRole("alert")).toHaveText("Enter a valid start date.");
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-09T17:00");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(active).toContainText("2d");
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  expect(state.saves).toBe(0);
  await active.getByRole("button", { name: "Edit start date", exact: true }).click();
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-13T17:00");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("alert")).toHaveText("Start date cannot be in the future.");
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-09T17:00");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(active).toContainText("3d");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-09T09:00:00Z"));
  expect(state.cloud?.commanders[0].note).toBe("Keep my note.");
  const afterEdit = state.saves;
  await page.reload();
  await expect(active).toContainText("3d");
  expect(state.saves).toBe(afterEdit);
  await active.getByRole("button", { name: "Mark as maxed", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as maxed", exact: true }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await completed.locator("summary").click();
  await expect(completed.locator("summary")).toContainText("3d");
  const queued = page.getByRole("listitem").filter({ hasText: "Joan of Arc" });
  await expect(queued).toContainText("Est. max Nov 15, 2026");
  await completed.getByRole("button", { name: "Edit start date", exact: true }).click();
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-11T17:00");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(completed.locator("summary")).toContainText("1d");
  await expect(queued).toContainText("Est. max Nov 13, 2026");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-11T09:00:00Z"));
  await page.clock.setFixedTime(new Date("2026-11-14T09:00:00Z"));
  await completed.getByRole("button", { name: "Edit start date", exact: true }).click();
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-13T17:00");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("alert")).toHaveText("Start date cannot be after the maxed date.");
  expect(state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-11T09:00:00Z"));
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("date editor preserves remote corrections and keeps an edited draft during refresh", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Original note.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Edit start date", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit start date for Sun Tzu" });
  const correctedStart = Date.parse("2026-11-09T09:00:12.345Z");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:00:00Z", commanders: [
    { ...state.cloud!.commanders[0], startedAt: correctedStart, note: "Corrected on another device." },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("article textarea")).toHaveValue("Corrected on another device.");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders[0].startedAt)).toBe(correctedStart);
  expect(state.saves).toBe(0);

  await page.getByRole("button", { name: "Edit start date", exact: true }).click();
  await expect(editor.getByLabel("Start date", { exact: true })).toHaveValue("2026-11-09T17:00");
  await editor.getByLabel("Start date", { exact: true }).fill("2026-11-08T17:00");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:30:00Z", commanders: [
    { ...state.cloud!.commanders[0], startedAt: Date.parse("2026-11-11T09:00:00Z"), note: "Latest remote note." },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("article textarea")).toHaveValue("Latest remote note.");
  await expect(editor.getByLabel("Start date", { exact: true })).toHaveValue("2026-11-08T17:00");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-08T09:00:00Z"));
  expect(state.cloud?.commanders[0].note).toBe("Latest remote note.");
});
