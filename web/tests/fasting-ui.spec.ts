import { createHash } from "node:crypto";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import {
  applyFastingAction,
  emptyFasting,
  type FastingData,
} from "../src/modules/fasting/lib/types";
async function login(context: BrowserContext) {
  await context.addCookies([
    {
      name: "life_session",
      value: createHash("sha256")
        .update("mnt-session-v1:fixture-password")
        .digest("hex"),
      url: "http://127.0.0.1:3102",
      httpOnly: true,
    },
  ]);
}
async function fixture(
  page: Page,
  state: {
    cloud: FastingData;
    writes: number;
    online: boolean;
    revision: number;
    reads?: number;
  },
) {
  await page.route("**/_serverFn/**", async (route) => {
    const url = new URL(route.request().url()),
      name = Buffer.from(
        url.pathname.split("/").pop()!,
        "base64url",
      ).toString();
    const raw = route.request().postData() ?? url.searchParams.get("payload");
    const input = raw
      ? (fromJSON(JSON.parse(raw)) as {
          data: {
            pathname?: string;
            value?: FastingData;
            context?: { expected: { generation: string; revision: number } };
          };
        })
      : null;
    let result: unknown;
    if (name.includes("fetchFasting")) {
      state.reads = (state.reads ?? 0) + 1;
      result = {
        ok: true,
        data: state.cloud,
        version: { generation: "fixture", revision: state.revision },
        serverTime: new Date().toISOString(),
        catalogVersion: 1,
      };
    } else if (name.includes("getBlobStatus"))
      result = { configured: true, connected: true };
    else if (name.includes("getStorageStatus")) {
      const s = { configured: true, connected: true };
      result = { blob: s, supabase: s, coordinator: s };
    } else if (
      name.includes("saveJsonBlob") &&
      input?.data.pathname === "fasting/data.json"
    ) {
      if (
        state.online &&
        input.data.context?.expected.revision !== state.revision
      )
        result = {
          ok: false,
          conflict: true,
          error: "Another device changed this document.",
        };
      else if (state.online) {
        state.cloud = input.data.value!;
        state.writes++;
        state.revision++;
        result = {
          ok: true,
          value: state.cloud,
          updatedAt: state.cloud.updatedAt,
          version: { generation: "fixture", revision: state.revision },
        };
      } else
        result = {
          ok: false,
          error: "Storage unavailable · recorded change pending",
        };
    } else if (name.includes("loadJsonBlob"))
      result = { ok: true, envelope: null };
    else {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-tss-serialized": "true",
      },
      body: JSON.stringify(
        toCrossJSON({ result, error: undefined, context: {} }),
      ),
    });
  });
}
test("start, preview, local-only ticks, second client refresh, offline end and history undo", async ({
  page,
  context,
  browser,
}) => {
  await login(context);
  const state = {
    cloud: emptyFasting(),
    writes: 0,
    online: true,
    revision: 1,
    reads: 0,
  };
  await fixture(page, state);
  await page.goto("/fasting");
  await expect(
    page.getByRole("button", { name: "Plan your fast" }),
  ).toBeEnabled();
  expect(state.writes).toBe(0);
  await page.getByRole("button", { name: "Plan your fast" }).click();
  await page.getByRole("button", { name: "12h", exact: true }).click();
  const at = new Date(Date.now() - 3600000);
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
  await page.getByLabel(/Last calories/).fill(local);
  await page.getByRole("button", { name: "Review your plan" }).click();
  await page.getByRole("checkbox", { name: /I have read/ }).check();
  await page.getByRole("button", { name: "Start fast", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "End fast", exact: true }),
  ).toBeVisible();
  expect(state.cloud.sessions).toHaveLength(1);
  expect(state.writes).toBe(1);
  await page.getByRole("button", { name: /Ketones, explained/ }).click();
  await expect(
    page.getByText("Reading preview", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "End fast", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("1d", { exact: true })).toHaveCount(0);
  const before = state.writes,
    readsBefore = state.reads;
  await page.waitForTimeout(2200);
  expect(state.writes).toBe(before);
  expect(state.reads).toBe(readsBefore);
  const second = await browser.newContext();
  await login(second);
  const other = await second.newPage();
  await fixture(other, state);
  await other.goto("/fasting");
  await expect(
    other.getByRole("button", { name: "End fast", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Note", exact: true }).click();
  await page.getByLabel("Your note").fill("A quiet morning");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  state.online = false;
  await page.getByRole("button", { name: "End fast", exact: true }).click();
  await page
    .getByRole("button", { name: "End & record fast", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Storage unavailable");
  expect(state.cloud.sessions[0].endedAt).toBeNull();
  const savedEnd = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("life:fasting-recorded-end")!).endedAt,
  );
  expect(savedEnd).toBeTruthy();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  state.online = true;
  await page
    .locator("#main-content")
    .getByRole("button", { name: "Retry sync", exact: true })
    .click();
  await expect.poll(() => state.cloud.sessions[0].endedAt).toBe(savedEnd);
  await page.getByRole("link", { name: "History", exact: true }).click();
  await expect(
    page.getByText("A quiet morning", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByText("A quiet morning", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "calendar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /recorded$/ }).first(),
  ).toBeVisible();
  await second.close();
});
test("custom multi-day goals, light theme, reduced motion and narrow layout", async ({
  page,
  context,
}) => {
  await login(context);
  const state = {
    cloud: emptyFasting(),
    writes: 0,
    online: true,
    revision: 1,
    reads: 0,
  };
  await fixture(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() =>
    localStorage.setItem("life-v2-theme", "light"),
  );
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto("/fasting");
  await page.evaluate(() => document.documentElement.classList.add("light"));
  await page.getByRole("button", { name: "Plan your fast" }).click();
  await page.getByLabel("Duration", { exact: true }).fill("1");
  await page.getByLabel("Unit", { exact: true }).selectOption("days");
  await page.getByLabel("Extra hours", { exact: true }).fill("6");
  await page.getByRole("button", { name: "Review your plan" }).click();
  await page.getByRole("checkbox", { name: /I have read/ }).check();
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Start fast", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "End fast", exact: true }),
  ).toBeVisible();
  expect(state.cloud.sessions[0].plannedDurationSeconds).toBe(108000);
  await expect(
    page.getByRole("button", { name: "End fast", exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/tmp/life-fasting-mobile.png",
    fullPage: true,
  });
});

test("offline ending survives a conflicting remote goal correction", async ({
  page,
  context,
}) => {
  await login(context);
  const startedAt = new Date(Date.now() - 2 * 3600000).toISOString();
  const cloud = applyFastingAction(
    emptyFasting(),
    {
      action: "start",
      id: "conflict-session",
      startedAt,
      plannedDurationSeconds: 43200,
      startTimeZone: "Asia/Ulaanbaatar",
    },
    new Date().toISOString(),
  );
  const state = { cloud, writes: 0, online: true, revision: 1, reads: 0 };
  await fixture(page, state);
  await page.goto("/fasting");
  await expect(
    page.getByRole("button", { name: "End fast", exact: true }),
  ).toBeVisible();
  state.online = false;
  await page.getByRole("button", { name: "End fast", exact: true }).click();
  await page
    .getByRole("button", { name: "End & record fast", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Storage unavailable");
  const ending = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("life:fasting-recorded-end")!).endedAt,
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  state.cloud = applyFastingAction(
    state.cloud,
    { action: "update", id: "conflict-session", plannedDurationSeconds: 50400 },
    new Date().toISOString(),
  );
  state.revision++;
  state.online = true;
  await page
    .locator("#main-content")
    .getByRole("button", { name: "Retry sync", exact: true })
    .click();
  await expect(
    page.getByText("Compare the affected values", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("14h 00m");
  await page.getByRole("button", { name: "Keep cloud", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Apply my recorded end to this session",
      exact: true,
    })
    .click();
  await expect.poll(() => state.cloud.sessions[0].endedAt).toBe(ending);
  expect(state.cloud.sessions[0].plannedDurationSeconds).toBe(50400);
});

test("an unwell check-in keeps End available when previewing future reading", async ({
  page,
  context,
}) => {
  await login(context);
  const at = new Date(Date.now() - 600000).toISOString();
  let cloud = applyFastingAction(
    emptyFasting(),
    {
      action: "start",
      id: "unwell-session",
      startedAt: at,
      plannedDurationSeconds: 43200,
      startTimeZone: "Asia/Ulaanbaatar",
    },
    at,
  );
  cloud = applyFastingAction(
    cloud,
    {
      action: "check-in",
      id: "unwell-session",
      checkIn: {
        id: "unwell-checkin",
        at: new Date(Date.now() - 300000).toISOString(),
        mood: "I don't feel well",
      },
    },
    new Date().toISOString(),
  );
  const state = { cloud, writes: 0, online: true, revision: 1, reads: 0 };
  await fixture(page, state);
  await page.goto("/fasting");
  await expect(
    page.getByRole("button", { name: "End now", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Ketones, explained/ }).click();
  await expect(
    page.getByText("Reading preview", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "End now", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "End now", exact: true }).click();
  await expect.poll(() => state.cloud.sessions[0].endedAt).not.toBeNull();
});
