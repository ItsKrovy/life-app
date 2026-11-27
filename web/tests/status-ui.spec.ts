import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { applyFastingAction, emptyFasting } from "../src/modules/fasting/lib/types";
import { createDefaultSettings } from "../src/modules/savings/lib/defaults";
import { createDefaultAppData } from "../src/modules/spend/types";
import { defaultSchedule } from "../src/modules/status/lib/schedule";
import { createDefaultSubscriptionsData } from "../src/modules/subscriptions/lib/types";

const now = new Date("2026-10-26T04:00:00Z");
const at = now.toISOString();
const weather = {
  current: { time: now.getTime() / 1000, temperature_2m: -7.4, apparent_temperature: -12.1, relative_humidity_2m: 63, wind_speed_10m: 18.2, weather_code: 71, is_day: 1 },
  daily: {
    time: Array.from({ length: 5 }, (_, i) => Date.parse("2026-10-26T00:00:00+08:00") / 1000 + i * 86400),
    weather_code: [71, 0, 2, 61, 3], temperature_2m_max: [-2, 1, 2, 4, 0], temperature_2m_min: [-18, -8, -7, -4, -10], precipitation_probability_max: [70, 0, 10, 80, 20],
  },
};

async function fixtures(page: Page) {
  await page.context().addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  const spend = createDefaultAppData();
  spend.updatedAt = at;
  spend.budget.dailyLimit = 50_000;
  spend.expenses = [{ id: "fixture-expense", amount: 12_000, category: "food", note: "Lunch", date: "2026-10-26", createdAt: at }];
  const savings = { ...createDefaultSettings(), balance: 5_000_000 };
  const bills = createDefaultSubscriptionsData();
  bills.updatedAt = at;
  bills.bills = [{ id: "internet", name: "Internet", amount: 30_000, currency: "MNT", category: "Internet & phone", frequency: "monthly", nextDue: "2026-10-28", anchorDay: 28, paused: false, autopay: false, notes: "" }];
  const fasting = applyFastingAction(emptyFasting(), { action: "start", id: "fixture-fast-01", startedAt: "2026-10-26T03:00:00Z", plannedDurationSeconds: 12 * 3600, startTimeZone: "Asia/Ulaanbaatar" }, at, now.getTime());
  await page.addInitScript((updatedAt) => {
    localStorage.setItem("life:notes-v1", JSON.stringify({
      updatedAt,
      notes: [{ id: "utility-note", title: "Utility note", body: "Keep this note accessible." }],
    }));
  }, at);
  const documents: Record<string, unknown> = {
    "spend/data.json": spend,
    "status/data.json": { ...defaultSchedule(), updatedAt: at },
    "subscriptions/data.json": bills,
  };
  const counts = { writes: 0, reads: 0, weather: 0 };
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const raw = route.request().postData() ?? url.searchParams.get("payload");
    const input = raw ? fromJSON(JSON.parse(raw)) as { data: { pathname?: string } } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) { counts.reads++; result = { ok: true, envelope: { settings: savings, updatedAt: at } }; }
    else if (name.includes("loadJsonBlob")) {
      counts.reads++;
      const data = documents[input?.data.pathname ?? ""];
      result = { ok: true, envelope: data ? { data, updatedAt: at } : null };
    } else if (name.includes("fetchFasting")) result = { ok: true, data: fasting, version: { generation: "fixture", revision: 1 }, serverTime: at, catalogVersion: 2 };
    else if (/saveJsonBlob|savePlannerStateToBlob/.test(name)) { counts.writes++; result = { ok: true, updatedAt: at }; }
    else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  return counts;
}

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("Utility groups everyday tools, shares weather and fasting, and keeps module links working", async ({ page }) => {
  const counts = await fixtures(page);
  await page.route("https://api.open-meteo.com/**", async route => { counts.weather++; await route.fulfill({ json: weather }); });
  await page.clock.install({ time: now });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/status");
  const tabs = page.getByRole("navigation", { name: "Хэрэгслүүд", exact: true });
  await expect(tabs.getByRole("link")).toHaveText(["Халаагуур", "Цаг агаар", "Мацаг", "Солонгос хэл", "Кино", "Тэмдэглэл"]);
  await expect(tabs.getByRole("link", { name: "Халаагуур" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Халаагуурын хуваарь" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Санхүүгийн байдал" })).toHaveCount(0);
  const primary = page.getByRole("navigation", { name: "Primary", exact: true, includeHidden: true });
  const mobile = page.getByRole("navigation", { name: "Гар утасны үндсэн цэс", exact: true, includeHidden: true });
  for (const nav of [primary, mobile]) {
    await expect(nav.locator(".v2-nav-link")).toHaveText(["Нүүр", "Санхүү", "Үйлчилгээ"]);
    await expect(nav.getByRole("link", { name: "Хэрэгслүүд", exact: true, includeHidden: true })).toHaveAttribute("aria-current", "page");
  }
  for (const width of [320, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: test.info().outputPath("utility-heater.png"), fullPage: true });
  const indicator = page.locator(".v2-statusbar").getByRole("link", { name: /Цаг агаарын байдал Улаанбаатар/ });
  await expect(indicator).toHaveText("-12°C · Low -18°C");
  await expect(indicator).toHaveAccessibleName(/feels like -12°C, today’s low -18°C/);
  await indicator.hover();
  await expect(indicator).toHaveAttribute("title", /Feels like now: -12°C\nReported now: -7°C\nToday’s high: -2°C\nToday’s low: -18°C/);
  await indicator.click();
  await expect(page).toHaveURL(/\/status\/weather$/);
  await expect(tabs.getByRole("link", { name: "Цаг агаар" })).toHaveAttribute("aria-current", "page");
  const forecast = page.getByRole("region", { name: "Таван өдрийн урьдчилсан мэдээ" });
  await expect(forecast.getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("region", { name: "Цаг агаарын байдал Улаанбаатар" })).toContainText("18 км/цаг");
  expect(counts.weather).toBe(1);
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`status-weather-${width}.png`), fullPage: true });
  }
  await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих", exact: true }).click();
  await page.screenshot({ path: test.info().outputPath("status-weather-light.png"), fullPage: true });
  await tabs.getByRole("link", { name: "Халаагуур", exact: true }).click();
  await expect(page).toHaveURL(/\/status\/electric-heater-schedule$/);
  await expect(page.getByRole("heading", { name: "Халаагуурын хуваарь" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Хуваарь хадгалах", exact: true })).toBeVisible();
  await tabs.getByRole("link", { name: "Мацаг", exact: true }).click();
  const fasting = page.getByRole("region", { name: "Өндөр хоолны байдал" });
  await expect(fasting).toContainText("Хурдан хөгжиж байна");
  await expect(fasting.getByRole("timer")).toHaveText("00:11:00");
  const reads = counts.reads;
  await page.clock.fastForward(15 * 60 * 1000);
  await expect.poll(() => counts.weather).toBe(2);
  expect(counts.reads).toBe(reads);
  expect(counts.writes).toBe(0);

  await page.getByRole("link", { name: "Нээлттэй оройтон", exact: true }).click();
  await expect(page).toHaveURL(/\/fasting$/);
  await expect(tabs.getByRole("link", { name: "Мацаг", exact: true })).toHaveAttribute("aria-current", "page");
  for (const [label, path, heading] of [
    ["Korean", "korean", "Your lesson, in one place."],
    ["Movies", "movies", "Movie Tracking"],
    ["Notes", "notes", "Notes"],
  ]) {
    await tabs.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${path}$`));
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect(tabs.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(mobile.getByRole("link", { name: "Хэрэгслүүд", exact: true, includeHidden: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".v2-breadcrumb")).toContainText("Үйлчилгээ");
  }
  await page.getByRole("link", { name: /Үйлчилгээ note/ }).click();
  await expect(page).toHaveURL(/\/notes\/utility-note$/);
  await expect(tabs.getByRole("link", { name: "Тэмдэглэл", exact: true })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(tabs.getByRole("link", { name: "Тэмдэглэл", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "тэмдэглэл рүү буцах", exact: true })).toBeVisible();
  await tabs.getByRole("link", { name: "Халаагуур", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Халаагуурын хуваарь" })).toBeVisible();
  expect(counts.writes).toBe(0);

  await primary.getByRole("link", { name: "Санхүү", exact: true }).hover();
  const financeMenu = page.getByRole("navigation", { name: "Санхүү tabs", exact: true });
  await expect(financeMenu.getByRole("link")).toHaveText(["Зарлага", "Санах", "Төлбөр"]);
  await financeMenu.getByRole("link", { name: "Зарлага", exact: true }).click();
  await expect(page).toHaveURL(/\/spend$/);
  await expect(primary.getByRole("link", { name: "Санхүү", exact: true })).toHaveAttribute("aria-current", "page");

  const utilityMenu = page.getByRole("navigation", { name: "Үйлчилгээ tabs", exact: true });
  await primary.getByRole("link", { name: "Хэрэгслүүд", exact: true }).focus();
  await expect(utilityMenu.getByRole("link")).toHaveText(["Халаагуур", "Цаг агаар", "Мацаг", "Солонгос хэл", "Кино", "Тэмдэглэл"]);
  await page.keyboard.press("Tab");
  await expect(utilityMenu.getByRole("link", { name: "Халаагуур", exact: true })).toBeFocused();
  await primary.getByRole("link", { name: "Хэрэгслүүд", exact: true }).hover();
  await utilityMenu.getByRole("link", { name: "Тэмдэглэл", exact: true }).hover();
  await page.screenshot({ path: test.info().outputPath("utility-hover-menu.png"), fullPage: true });
  await utilityMenu.getByRole("link", { name: "Тэмдэглэл", exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(tabs.getByRole("link", { name: "Тэмдэглэл", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(utilityMenu).toBeHidden();
  await primary.getByRole("link", { name: "Хэрэгслүүд", exact: true }).hover();
  await expect(utilityMenu).toBeVisible();
  await page.mouse.move(800, 100);
  await expect(utilityMenu).toBeHidden();
  await primary.getByRole("link", { name: "Хэрэгслүүд", exact: true }).focus();
  await expect(utilityMenu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(utilityMenu).toBeHidden();
  await expect(primary.getByRole("link", { name: "Хэрэгслүүд", exact: true })).toBeFocused();
  expect(errors).toEqual([]);
});

test("weather handles first-load errors, preserves readings on failure, and recovers on reconnect", async ({ page }) => {
  const counts = await fixtures(page);
  let fail = true;
  await page.route("https://api.open-meteo.com/**", async route => {
    counts.weather++;
    await route.fulfill(fail ? { status: 429, json: { error: true } } : { json: weather });
  });
  await page.goto("/status/weather");
  const status = page.getByRole("region", { name: "Цаг агаарын байдал Улаанбаатар" });
  await expect(status).toContainText("Цаг агаарын нөхцөл байдал бэлэн биш байна.");
  await expect(page.locator(".v2-statusbar")).toContainText("Цаг агаарын нөхцөл байдал байхгүй");
  await expect(status).not.toContainText("0°C");
  fail = false;
  await page.getByRole("button", { name: "Цаг агаарын шинэчлэл" }).click();
  await expect(status).toContainText("-7°C");
  await expect(status).not.toContainText("Цаг агаарын нөхцөл байдал бэлэн биш байна.");
  fail = true;
  await page.getByRole("button", { name: "Цаг агаарын шинэчлэл" }).click();
  await expect(status).toContainText("Showing the last reading");
  await expect(status).toContainText("-7°C");
  await expect(page.locator(".v2-statusbar")).toContainText("last reading");
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(status).not.toContainText("Showing the last reading");
  await expect(page.locator(".v2-statusbar")).not.toContainText("last reading");
  expect(counts.weather).toBe(4);
  expect(counts.writes).toBe(0);
});
