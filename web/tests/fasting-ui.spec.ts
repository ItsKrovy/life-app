import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule, type HeaterSchedule } from "../src/modules/status/lib/schedule";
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
    heater?: HeaterSchedule;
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
        catalogVersion: 2,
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
      result = {
        ok: true,
        envelope: input?.data.pathname === "status/data.json" && state.heater
          ? { data: state.heater, updatedAt: state.heater.updatedAt }
          : null,
      };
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
    page.getByRole("button", { name: "Уурхайгаа төлөвлөөрэй" }),
  ).toBeEnabled();
  expect(state.writes).toBe(0);
  await expect(page.getByRole("link", { name: "Идэвхтэй мацаг нээх" })).toHaveCount(0);
  await page.getByRole("button", { name: "Уурхайгаа төлөвлөөрэй" }).click();
  await page.getByRole("button", { name: "12h", exact: true }).click();
  const at = new Date(Date.now() - 3600000);
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19)
    .replace(/:00$/, "");
  await page.getByLabel(/Сүүлийн калори/).fill(local);
  await page.getByRole("button", { name: "Төлөвлөгөөгөө хянана уу" }).click();
  await page.getByRole("checkbox", { name: /удирдамжийг уншсан/ }).check();
  await page.getByRole("button", { name: "Мацаг эхлүүлэх", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
  ).toBeVisible();
  await expect.poll(() => state.cloud.sessions).toHaveLength(1);
  expect(state.writes).toBe(1);
  await expect(page.getByRole("link", { name: "Идэвхтэй мацаг нээх" }).getByRole("timer")).toHaveText("00:11:00");
  await page.getByRole("button", { name: /24–36 цаг.*кетоз/ }).click();
  await expect(
    page.getByText("Унших урьдчилсан хувилбар", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Beta-hydroxybutyrate \(BHB\) and acetoacetate/)).toBeVisible();
  const autophagy = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Мацаг ба аутофаги", exact: true }),
  });
  await expect(autophagy.getByText(/cells break down and reuse damaged/)).toBeVisible();
  await expect(autophagy.getByRole("table")).toBeVisible();
  await autophagy.getByText("Эх сурвалж болон орчин нөхцөл", { exact: true }).click();
  await expect(page.getByRole("link", { name: "Discoveries of Mechanisms for Autophagy" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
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
    other.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Тэмдэглэл", exact: true }).click();
  await page.getByLabel("Таны тэмдэглэл").fill("A quiet morning");
  await page.getByRole("button", { name: "Санах тэмдэглэл", exact: true }).click();
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  state.online = false;
  await page.getByRole("button", { name: "Мацаг дуусгах", exact: true }).click();
  await page
    .getByRole("button", { name: "Мацаг дуусгаж бүртгэх", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Storage байхгүй");
  expect(state.cloud.sessions[0].endedAt).toBeNull();
  const savedEnd = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("life:fasting-recorded-end")!).endedAt,
  );
  expect(savedEnd).toBeTruthy();
  await page.getByRole("button", { name: "Хаах", exact: true }).click();
  state.online = true;
  await page
    .locator("#main-content")
    .getByRole("button", { name: "Синк дахин хийх", exact: true })
    .click();
  await expect.poll(() => state.cloud.sessions[0].endedAt).toBe(savedEnd);
  await expect(page.getByRole("link", { name: "Идэвхтэй мацаг нээх" })).toHaveCount(0);
  await page.getByRole("link", { name: "Түүх", exact: true }).click();
  await expect(
    page.getByText("A quiet morning", { exact: true }),
  ).toBeVisible();
  const writesBeforeExport = state.writes;
  const [history] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Экспортлох", exact: true }).click(),
  ]);
  expect(history.suggestedFilename()).toBe("fasting-history.json");
  expect(JSON.parse(await readFile((await history.path())!, "utf8")).sessions[0].endedAt).toBe(savedEnd);
  await expect(page.getByText("Мацгийн түүхийг татаж эхэллээ", { exact: true })).toBeVisible();
  expect(state.writes).toBe(writesBeforeExport);
  await page.getByRole("button", { name: "Устгах", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Асууруулах", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Асууруулах", exact: true }).click();
  await expect(
    page.getByText("A quiet morning", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "calendar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /recorded$/ }).first(),
  ).toBeVisible();
  await second.close();
});

test("top-bar timer follows an active fast across pages, local ticks and remote corrections", async ({ page, context }) => {
  await login(context);
  const at = new Date().toISOString();
  const cloud = applyFastingAction(emptyFasting(), {
    action: "start",
    id: "status-session",
    startedAt: new Date(Date.now() - 30 * 3600000).toISOString(),
    plannedDurationSeconds: 60 * 3600,
    startTimeZone: "Asia/Ulaanbaatar",
  }, at);
  const state = {
    cloud, writes: 0, online: true, revision: 1, reads: 0,
    heater: { ...defaultSchedule(), mode: "repeat" as const, startsAt: at },
  };
  await fixture(page, state);
  await page.clock.install({ time: new Date() });
  await page.goto("/");
  const indicator = page.getByRole("link", { name: "Идэвхтэй мацаг нээх" });
  const timer = indicator.getByRole("timer");
  await expect(page.locator(".v2-statusbar")).toHaveText(/Халаагуур асаалттай\s*·\s*01:06:00/);
  await expect(timer).toHaveAttribute("aria-label", "Мацаг дуусах хүртэл");
  const reads = state.reads;
  await page.clock.runFor(61000);
  await expect(timer).toHaveText("01:05:59");
  expect(state.reads).toBe(reads);
  expect(state.writes).toBe(0);
  await page.clock.fastForward(65 * 60_000);
  expect(state.reads).toBe(reads);
  expect(state.writes).toBe(0);

  await indicator.click();
  await expect(page).toHaveURL(/\/fasting$/);
  await expect(page.getByRole("button", { name: "Мацаг дуусгах", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Life-ийн нүүр", exact: true }).click();
  await expect(timer).toBeVisible();

  state.cloud = applyFastingAction(state.cloud, {
    action: "update", id: "status-session",
    startedAt: new Date(Date.now() - 2 * 3600000).toISOString(),
  }, new Date().toISOString());
  state.revision++;
  const refresh = page.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ });
  const previousReads = state.reads;
  await refresh.click();
  await expect.poll(() => state.reads).toBeGreaterThan(previousReads);
  await page.clock.runFor(1000);
  await expect(timer).toHaveText("02:10:00");
  await expect(indicator).toHaveAttribute("title", /remaining/);

  for (const width of [1440, 1200, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(timer).toBeVisible();
    const layout = await page.evaluate(() => {
      const status = document.querySelector(".fasting-indicator")!.getBoundingClientRect();
      const tools = document.querySelector(".v2-tools")!.getBoundingClientRect();
      return {
        width: document.documentElement.scrollWidth,
        overlapsTools: status.left < tools.right && status.right > tools.left && status.top < tools.bottom && status.bottom > tools.top,
      };
    });
    await page.screenshot({ path: `/tmp/life-fasting-statusbar-${width}.png` });
    expect(layout.width, JSON.stringify({ viewport: width, ...layout })).toBeLessThanOrEqual(width);
    expect(layout.overlapsTools, `Timer overlaps tools at ${width}px`).toBe(false);
  }
  await page.screenshot({ path: "/tmp/life-fasting-statusbar-mobile.png" });
  await page.setViewportSize({ width: 1440, height: 844 });
  state.cloud = applyFastingAction(state.cloud, {
    action: "update", id: "status-session", plannedDurationSeconds: 3600,
  }, new Date().toISOString());
  state.revision++;
  await refresh.click();
  await expect(timer).toHaveText("00:00:00");
  await expect(indicator).toHaveAttribute("title", /Goal time reached/);
  expect(state.cloud.sessions[0].endedAt).toBeNull();
  state.cloud = applyFastingAction(state.cloud, {
    action: "end", id: "status-session", endedAt: new Date().toISOString(),
  }, new Date().toISOString());
  state.revision++;
  await refresh.click();
  await expect(indicator).toHaveCount(0);
  expect(state.writes).toBe(0);
});
test("Marathon starts without duration, syncs, changes plans and records its ending", async ({ page, context, browser }) => {
  await login(context);
  const state = { cloud: emptyFasting(), writes: 0, online: true, revision: 1, reads: 0 };
  await fixture(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/fasting");
  await page.getByRole("button", { name: "Уурхайгаа төлөвлөөрэй" }).click();
  await page.getByRole("button", { name: "Марафон · хугацаагүй", exact: true }).click();
  await expect(page.getByLabel("Үргэлжлэх хугацаа", { exact: true })).toHaveCount(0);
  const begin = new Date(Date.now() - 5 * 3600000);
  const local = new Date(begin.getTime() - begin.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  await page.getByLabel(/Сүүлийн калори/).fill(local);
  await page.getByRole("button", { name: "Төлөвлөгөөгөө хянана уу" }).click();
  await expect(page.getByRole("dialog")).toContainText("Тогтмол төгсөх цаг байхгүй");
  await expect(page.getByRole("checkbox", { name: /Goal reminder/ })).toHaveCount(0);
  await page.getByRole("checkbox", { name: /удирдамжийг уншсан/ }).check();
  await page.getByRole("button", { name: "Мацаг эхлүүлэх", exact: true }).click();
  await expect(page.getByRole("button", { name: "Мацаг дуусгах", exact: true })).toBeVisible();
  await expect.poll(() => state.cloud.sessions.length).toBe(1);
  expect(state.cloud.sessions[0].plannedDurationSeconds).toBeNull();
  const indicator = page.getByRole("link", { name: "Идэвхтэй мацаг нээх" });
  await expect(indicator.getByRole("timer")).toHaveAttribute("aria-label", "Өнгөрсөн мацгийн хугацаа");
  await expect(indicator.getByRole("timer")).toHaveText("00:05:00");
  const reads = state.reads, writes = state.writes;
  await page.waitForTimeout(2100);
  expect(state.reads).toBe(reads);
  expect(state.writes).toBe(writes);
  await page.reload();
  await page.getByRole("button", { name: "Засварлах төлөвлөгөө", exact: true }).click();
  await expect(page.getByRole("button", { name: "Марафон · хугацаагүй", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "12h", exact: true }).click();
  await page.getByRole("button", { name: "Төлөвлөгөөгөө хянана уу" }).click();
  await page.getByRole("button", { name: "Засахыг хадгалах" }).click();
  await expect.poll(() => state.cloud.sessions[0].plannedDurationSeconds).toBe(43200);
  await expect(indicator.getByRole("timer")).toHaveAttribute("aria-label", "Мацаг дуусах хүртэл");
  await page.getByRole("button", { name: "Засварлах төлөвлөгөө", exact: true }).click();
  await page.getByRole("button", { name: "Марафон · хугацаагүй", exact: true }).click();
  await page.getByRole("button", { name: "Төлөвлөгөөгөө хянана уу" }).click();
  await page.getByRole("button", { name: "Засахыг хадгалах" }).click();
  await expect.poll(() => state.cloud.sessions[0].plannedDurationSeconds).toBeNull();
  const second = await browser.newContext();
  try {
    await login(second);
    const other = await second.newPage();
    await fixture(other, state);
    await other.goto("/status/fasting");
    await expect(other.getByRole("heading", { name: "Өндөр хоолны байдал" })).toBeVisible();
    await expect(other.getByText("Марафон · хугацаагүй · Started", { exact: false })).toBeVisible();
    await expect(other.locator(".status-fasting-countdown")).toContainText("Өнгөрсөн хугацаа");
    await page.screenshot({ path: "/tmp/life-fasting-marathon.png", fullPage: true });
    await page.getByRole("button", { name: "Мацаг дуусгах", exact: true }).click();
    await page.getByRole("button", { name: "Мацаг дуусгаж бүртгэх", exact: true }).click();
    await expect.poll(() => state.cloud.sessions[0].endedAt).toBeTruthy();
    await expect(indicator).toHaveCount(0);
    await page.getByRole("link", { name: "Түүх", exact: true }).click();
    await expect(page.getByText("Fast recorded · Марафон · хугацаагүй", { exact: false })).toBeVisible();
    await other.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ }).click();
    await expect(other.getByText("Үйл ажиллагаагүй хурдан", { exact: true })).toBeVisible();
  } finally {
    await second.close();
  }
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
  await page.getByRole("button", { name: "Уурхайгаа төлөвлөөрэй" }).click();
  await page.getByLabel("Үргэлжлэх хугацаа", { exact: true }).fill("1");
  await page.getByLabel("Нэгж", { exact: true }).selectOption("days");
  await page.getByLabel("Нэмэлт цагийн хугацаа", { exact: true }).fill("6");
  await page.getByRole("button", { name: "Төлөвлөгөөгөө хянана уу" }).click();
  await page.getByRole("checkbox", { name: /удирдамжийг уншсан/ }).check();
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Мацаг эхлүүлэх", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
  ).toBeVisible();
  expect(state.cloud.sessions[0].plannedDurationSeconds).toBe(108000);
  await expect(
    page.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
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
    page.getByRole("button", { name: "Мацаг дуусгах", exact: true }),
  ).toBeVisible();
  state.online = false;
  await page.getByRole("button", { name: "Мацаг дуусгах", exact: true }).click();
  await page
    .getByRole("button", { name: "Мацаг дуусгаж бүртгэх", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Storage байхгүй");
  const ending = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("life:fasting-recorded-end")!).endedAt,
  );
  await page.getByRole("button", { name: "Хаах", exact: true }).click();
  state.cloud = applyFastingAction(
    state.cloud,
    { action: "update", id: "conflict-session", plannedDurationSeconds: 50400 },
    new Date().toISOString(),
  );
  state.revision++;
  state.online = true;
  await page
    .locator("#main-content")
    .getByRole("button", { name: "Синк дахин хийх", exact: true })
    .click();
  await expect(
    page.getByText("нөлөөлсөн үнэ цэнийг харьцуулах", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("14 цаг 00 мин");
  const [backup] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Энэ хувилбарыг татах" }).first().click(),
  ]);
  expect(backup.suggestedFilename()).toBe("my-personal-space-fasting-this-device.json");
  await expect(page.getByText("Нөөц хувилбарыг татаж эхэллээ", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Үүлэн сангийн хувилбарыг хадгалах", exact: true }).click();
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
    page.getByRole("button", { name: "Одоо дуусгах", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /24–36 цаг.*кетоз/ }).click();
  await expect(
    page.getByText("Унших урьдчилсан хувилбар", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Одоо дуусгах", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Одоо дуусгах", exact: true }).click();
  await expect.poll(() => state.cloud.sessions[0].endedAt).not.toBeNull();
});
