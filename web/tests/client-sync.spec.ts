import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule } from "../src/modules/status/lib/schedule";
import { createDefaultAppData, type AppData } from "../src/modules/spend/types";
import type { SaveContext } from "../src/lib/coordinator-client";
import { emptyFasting } from "../src/modules/fasting/lib/types";
import { createDefaultSettings } from "../src/modules/savings/lib/defaults";

// A loopback-only browser reports offline even while the fixture endpoints are available.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => true }));
});

test("open, reload, resume, and manual retry refresh without polling or echoing remote reads", async ({ context, page }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256")
    .update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let schedule = { ...defaultSchedule(), enabled: true, updatedAt: "2026-10-05T00:00:00Z" };
  const stale = { ...schedule, enabled: false };
  await context.addInitScript(value => {
    if (!localStorage.getItem("life:status-v1")) {
      localStorage.setItem("life:status-v1", JSON.stringify(value));
      localStorage.setItem("life:status-v1:base", JSON.stringify(value));
    }
  }, stale);
  let checks = 0;
  let reads = 0;
  let writes = 0;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: typeof schedule } } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      checks++;
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) {
      const isStatus = request?.data.pathname === "status/data.json";
      if (isStatus) reads++;
      result = { ok: true, envelope: isStatus ? { updatedAt: schedule.updatedAt, data: schedule } : null };
    } else if (name.includes("saveJsonBlob") && request?.data.pathname === "status/data.json") {
      writes++;
      schedule = request.data.value!;
      result = { ok: true, updatedAt: schedule.updatedAt, value: schedule };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });

  const badge = page.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ });
  const enabled = page.getByRole("checkbox", { name: "Хуваарийг идэвхжүүлэх" });
  await page.clock.install({ time: new Date("2026-10-05T00:09:00Z") });
  await page.goto("/status");
  await expect(badge).toContainText("Coordinator: Холбогдсон");
  await expect(enabled).toBeChecked();
  expect(checks).toBeGreaterThan(0);
  expect(reads).toBeGreaterThan(0);
  expect(writes).toBe(0);

  let previousChecks = checks;
  schedule = { ...schedule, enabled: false, updatedAt: "2026-10-05T01:00:00Z" };
  await page.reload();
  await expect(enabled).not.toBeChecked();
  await expect.poll(() => checks).toBeGreaterThan(previousChecks);

  previousChecks = checks;
  const previousReads = reads;
  schedule = { ...schedule, enabled: true, updatedAt: "2026-10-05T02:00:00Z" };
  await page.clock.fastForward(15 * 60_000);
  expect(checks).toBe(previousChecks);
  expect(reads).toBe(previousReads);
  expect(writes).toBe(0);

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(enabled).toBeChecked();
  expect(reads).toBeGreaterThan(previousReads);
  expect(checks).toBe(previousChecks);
  expect(writes).toBe(0);

  schedule = { ...schedule, enabled: false, updatedAt: "2026-10-05T03:00:00Z" };
  await badge.click();
  await expect(enabled).not.toBeChecked();
  await expect.poll(() => checks).toBeGreaterThan(previousChecks);
  expect(writes).toBe(0);

  previousChecks = checks;
  await enabled.check();
  await page.getByRole("button", { name: "Хуваарь хадгалах", exact: true }).click();
  await expect.poll(() => writes).toBe(1);
  await expect(page.getByText("Хуваарийг синк хийлээ", { exact: true })).toBeVisible();
  expect(schedule.enabled).toBe(true);
  await page.getByRole("link", { name: "Life-ийн нүүр", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.clock.fastForward(15 * 60_000);
  expect(checks).toBe(previousChecks);
  expect(writes).toBe(1);
});

test("a cached 3600 expense survives failed saves and retries with Supabase online", async ({ context, page }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256")
    .update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  const base = createDefaultAppData();
  base.budget = { dailyLimit: 80000, updatedAt: "2026-10-04T00:00:00Z" };
  const local = { ...base, expenses: [{ id: "expense-3600", amount: 3600, category: "food",
    note: "Recovery fixture", date: "2026-10-04", createdAt: "2026-10-04T01:00:00Z" }],
    updatedAt: "2026-10-04T01:00:00Z" };
  await context.addInitScript(({ base, local }) => {
    if (localStorage.getItem("life:spend-v1")) return;
    localStorage.setItem("life:spend-v1", JSON.stringify(local));
    localStorage.setItem("life:spend-v1:base", JSON.stringify(base));
    localStorage.setItem("life:spend-v1:pending", JSON.stringify(local));
  }, { base, local });
  const reorder = (value: AppData): AppData => JSON.parse(JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().reverse().map(key => [key, item[key]]))
      : item));
  const planner = {
    updatedAt: base.budget.updatedAt,
    settings: { ...createDefaultSettings(), reminderStartMonth: "2026-10" },
  };
  let cloud = reorder(base);
  let revision = 20;
  let acceptWrites = false;
  const attempts: { value: AppData; context: SaveContext }[] = [];
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions") && !name.includes("fetchFasting")) {
      await route.continue();
      return;
    }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as {
      data: { pathname?: string; value: AppData; context: SaveContext }
    } : null;
    const version = { generation: "fixture-generation", revision };
    let result: unknown;
    if (name.includes("fetchFasting")) result = {
      ok: true,
      data: emptyFasting(),
      version: { generation: "fasting-fixture", revision: 1 },
      serverTime: new Date().toISOString(),
      catalogVersion: 2,
    };
    else if (name.includes("getStorageStatus")) result = {
      blob: { configured: true, connected: false },
      supabase: { configured: true, connected: true },
      coordinator: { configured: true, connected: true },
    };
    else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: planner };
    else if (name.includes("loadJsonBlob")) result = { ok: true, version,
      envelope: request?.data.pathname === "spend/data.json" ? { data: cloud, updatedAt: cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "spend/data.json") {
      attempts.push({ value: request.data.value, context: request.data.context });
      if (!acceptWrites) result = { ok: false, error: "Storage unavailable" };
      else {
        expect(request.data.context.expected).toEqual(version);
        cloud = reorder(request.data.value);
        revision++;
        result = { ok: true, updatedAt: cloud.updatedAt, value: cloud,
          version: { ...version, revision } };
      }
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.goto("/spend/expenses");
  await expect(page.locator(".sync-badge")).toHaveText("Синк алдаатай");
  await expect(page.locator(".sync-badge")).toHaveAttribute("title", /Storage unavailable/);
  await expect(page.locator(".v2-topbar .sync-badge")).toBeVisible();
  await expect(page.getByText("Recovery fixture", { exact: true })).toBeVisible();
  expect(cloud.expenses).toHaveLength(0);
  expect(attempts.length).toBeGreaterThan(0);
  acceptWrites = true;
  await page.getByRole("button", { name: "Синк дахин хийх", exact: true }).click();
  await expect(page.locator(".sync-badge")).toHaveText("Үүлэнд хадгалсан");
  expect(cloud.expenses).toHaveLength(1);
  expect(cloud.expenses[0].amount).toBe(3600);
  expect(attempts.at(-1)?.context).toEqual(attempts[0].context);
  const saves = attempts.length;
  await page.reload();
  await expect(page.locator(".sync-badge")).toHaveText("Үүлэнд хадгалсан");
  await expect(page.getByText("Recovery fixture", { exact: true })).toBeVisible();
  expect(attempts).toHaveLength(saves);
  expect(await page.evaluate(() => localStorage.getItem("life:spend-v1:pending"))).toBeNull();
});
