import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import { normalizeAppData } from "../src/modules/spend/lib/appData";
import { createDefaultAppData } from "../src/modules/spend/types";
import { createDefaultSettings } from "../src/modules/savings/lib/defaults";

test.use({ hasTouch: true });

test.beforeEach(async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service, r2: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("/subscriptions/lib/fx.functions")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: serverResult(result) });
  });
});

test("workspace navigation, keyboard search, direct expense entry and mobile menu", async ({ page }) => {
  await page.setViewportSize({ width: 2240, height: 1177 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Хажуугийн цэсийг хураах" })).toBeVisible();
  await page.getByRole("button", { name: "Хажуугийн цэсийг хураах" }).click();
  await expect(page.locator(".v2-app")).toHaveClass(/sidebar-collapsed/);
  await page.getByRole("button", { name: "Хажуугийн цэсийг дэлгэх" }).click();
  await expect(page.locator("aside").getByText("Хувийн", { exact: true })).toHaveCount(0);
  await expect(page.locator("aside").getByRole("link", { name: /^(Тэмдэглэл|Үзэх жагсаалт|Мацаг)$/ })).toHaveCount(0);
  await expect(page.locator("aside").getByRole("link", { name: "Тоглоом" })).toBeVisible();
  await page.locator("aside").getByRole("link", { name: "AI", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "AI", exact: true }).getByRole("link", { name: "Хадгаламж", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("combobox", { name: "Очих хуудас хайх" }).fill("loans");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/loans$/);
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("navigation", { name: "Таны хэсгүүд", exact: true }).getByRole("link", { name: "Тойм", exact: true }).click();
  await page.getByRole("button", { name: "Зарлага нэмэх", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Зарлага нэмэх" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.screenshot({ path: "/tmp/agent-browser/workspace-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Гар утасны үндсэн цэс" }).getByRole("button", { name: "Бусад" }).click();
  await expect(page.getByRole("dialog", { name: "Таны хэсгүүд" })).toBeVisible();
  await page.getByRole("dialog").getByRole("link", { name: "Тоглоом", exact: true }).click();
  await expect(page).toHaveURL(/\/gaming$/);
  await expect(page.getByRole("heading", { name: "Rise of Kingdoms" })).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/workspace-mobile.png", fullPage: true });
});

test("page search ranks direct destinations and opens them from keyboard and touch", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Хажуугийн цэсийг хураах" })).toBeEnabled();
  const search = page.getByRole("button", { name: "Хэсгүүдээс хайх" });
  const dialog = page.getByRole("dialog", { name: "Хуудас хайх" });
  const query = dialog.getByRole("combobox", { name: "Очих хуудас хайх" });
  const results = dialog.getByRole("option");

  await page.keyboard.press("Control+k");
  await expect(query).toBeFocused();
  await query.fill("transactions");
  await expect(results.first()).toHaveAttribute("href", "/spend/transactions");
  await query.press("Enter");
  await expect(page).toHaveURL(/\/spend\/transactions$/);
  await expect(page.getByRole("heading", { name: "Гүйлгээ", exact: true })).toBeVisible();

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
  await expect(page.getByRole("heading", { name: "Цалингийн бүртгэл", exact: true })).toBeVisible();

  await search.click();
  await query.fill("xyzzy");
  await expect(dialog.getByRole("status")).toHaveText("Хуудас олдсонгүй.");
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
  await expect(page.getByRole("navigation", { name: "Хэрэгслүүд", exact: true }).getByRole("link", { name: "Халаагуур" })).toHaveAttribute("aria-current", "page");
});

test("retired modules are absent from navigation and their routes are unavailable", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('a[href^="/korean"]')).toHaveCount(0);
  const search = page.getByRole("dialog", { name: "Хуудас хайх" });
  await expect(async () => {
    if (!await search.isVisible()) {
      await page.getByRole("button", { name: "Хэсгүүдээс хайх" }).click();
    }
    await expect(search).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await search.getByRole("combobox").fill("Солонгос");
  await expect(search.getByRole("status")).toHaveText("Хуудас олдсонгүй.");

  for (const path of ["/korean", "/korean/grades", "/notes", "/notes/old", "/movies", "/fasting", "/fasting/history"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Хуудас олдсонгүй" })).toBeVisible();
  }
  const result = await page.request.post("/api/korean/operation", { data: { action: "read" } });
  expect(result.status()).toBe(404);
});

test("spending export downloads a backup and keeps feedback above mobile navigation", async ({ page }) => {
  const hydrationErrors: string[] = [];
  page.on("pageerror", error => hydrationErrors.push(error.message));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/spend/settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Экспортын мэдээлэл" }).tap(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^spendly-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(await readFile((await download.path())!, "utf8"))).toHaveProperty("expenses");
  const feedback = page.locator("[data-sonner-toast]").filter({ hasText: "Зарлагын нөөц файлыг татаж эхэллээ" });
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveCSS("transition-duration", "0s");
  const background = () => feedback.evaluate(node => getComputedStyle(node).backgroundColor);
  const darkBackground = await background();
  await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих" }).tap();
  expect(await background()).not.toBe(darkBackground);
  const toastBox = (await feedback.boundingBox())!;
  const navBox = (await page.getByRole("navigation", { name: "Гар утасны үндсэн цэс" }).boundingBox())!;
  expect(toastBox.x).toBeGreaterThanOrEqual(0);
  expect(toastBox.x + toastBox.width).toBeLessThanOrEqual(320);
  expect(toastBox.y + toastBox.height).toBeLessThan(navBox.y);
  const dismiss = feedback.getByRole("button", { name: "Мэдэгдэл хаах" });
  await expect(dismiss).toHaveCSS("width", "44px");
  await dismiss.tap();
  await expect(feedback).toHaveCount(0);
  await page.evaluate(() => {
    URL.createObjectURL = () => { throw new Error("Download blocked"); };
  });
  await page.getByRole("button", { name: "Экспортын мэдээлэл" }).tap();
  await expect(page.getByRole("alert").filter({ hasText: "Зарлагын нөөц файлыг татаж чадсангүй" })).toBeVisible();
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
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: serverResult(result) });
  });

  await page.goto("/savings/retirement");
  await expect(page.getByText(accountNumber, { exact: true })).toBeVisible();
  const copy = page.getByRole("button", { name: "Хуулах", exact: true });
  await copy.click();
  await expect(page.getByText("Хадгаламж товчоонд хуулбарласан дансны дугаар", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(accountNumber);
  await page.getByRole("tab", { name: "Файл" }).click();
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
  await page.getByRole("button", { name: "Экспортын PNG" }).click();
  await expect(page.getByText("PNG файлыг үүлэн санд хадгаллаа", { exact: true })).toBeVisible();
  await expect(page.getByText(file.pathname, { exact: true })).toBeVisible();

  const [pdf] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "PDF экспортлох" }).click(),
  ]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);
  expect((await readFile((await pdf.path())!)).subarray(0, 4).toString()).toBe("%PDF");
  await expect(page.getByText("Үүлэн санд хадгалж чадсангүй. PDF файлыг татаж эхэллээ.", { exact: true })).toBeVisible();

  const [snapshot] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Зургийг хадгалах" }).click(),
  ]);
  expect(snapshot.suggestedFilename()).toMatch(/^snapshot-real-balance-.*\.json$/);
  expect(JSON.parse(await readFile((await snapshot.path())!, "utf8")).settings.accountNumber).toBe(accountNumber);
  await expect(page.getByText("Үүлэн санд хадгалж чадсангүй. Нөөц файлыг татаж эхэллээ.", { exact: true })).toBeVisible();
});

test.describe("connected daily overview", () => {
  test.use({ timezoneId: "Asia/Ulaanbaatar" });

  test("uses stored documents, keeps theme choices and never writes from the overview", async ({ page }) => {
    const updatedAt = "2030-01-19T06:00:00.000Z";
    const defaults = createDefaultAppData();
    const spend = normalizeAppData({
      ...defaults, updatedAt, budget: { ...defaults.budget, dailyLimit: 75_000 },
      bankTransactions: [
        { id: "debit", note: "Өдрийн хоол", direction: "expense", amount: 48_000, balance: 812_000, missingAmount: 125,
          occurredAt: updatedAt, recordedAt: updatedAt, date: "2030-01-19" },
        { id: "credit", note: "Цалин", direction: "income", amount: 860_000, balance: 860_000,
          occurredAt: "2030-01-18T03:00:00Z", recordedAt: updatedAt, date: "2030-01-18" },
      ],
      expenses: [48_000, 72_000, 55_000, 94_000, 38_000, 81_000, 23_000, 51_000].map((amount, i) => ({
        id: "fixture-" + i, ...(i ? {} : { smsKey: "debit" }),
        amount, category: i % 2 ? "transport" : "food",
        note: i % 2 ? "Такси" : "Өдрийн хоол",
        date: "2030-01-" + (19 - i), createdAt: "2030-01-" + (19 - i) + "T06:00:00Z",
      })),
    });
    const documents = new Map<string, unknown>([
      ["spend/data.json", spend],
      ["subscriptions/data.json", { version: 1, updatedAt, payments: [],
        bills: ["Гар утас", "Хөгжим", "Интернэт", "Цахилгаан", "Түр зогсоосон"].map((name, i) => ({
          id: "bill-" + i, name, amount: 25_000 + i * 2200, frequency: "monthly", nextDue: "2030-01-" + (20 + i),
          category: ["Internet & phone", "Entertainment", "Software", "Utilities", "Other"][i], paused: i === 4,
        })) }],
    ]);
    const writes: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install({ time: new Date(updatedAt) });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "onLine", { get: () => true });
    });
    const time = Date.parse(updatedAt) / 1000;
    await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: {
      current: { time, temperature_2m: -12, apparent_temperature: -15, relative_humidity_2m: 53, wind_speed_10m: 8, weather_code: 2, is_day: 1 },
      daily: { time: [time], weather_code: [2], temperature_2m_max: [-10], temperature_2m_min: [-18], precipitation_probability_max: [20] },
    } }));
    await page.route("**/_serverFn/**", async route => {
      const url = new URL(route.request().url());
      const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
      if (name.includes("loadPlannerStateFromBlob")) {
        const settings = { ...createDefaultSettings(), balance: 1_250_000, reminderStartMonth: "2030-01" };
        const result = { ok: true, envelope: { updatedAt, settings } };
        return route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
          body: serverResult(result) });
      }
      if (name.includes("saveJsonBlob") || name.includes("savePlannerStateToBlob")) {
        writes.push("save");
        return route.abort();
      }
      if (!name.includes("loadJsonBlob")) return route.fallback();
      const payload = route.request().postData() ?? url.searchParams.get("payload");
      const request = fromJSON(JSON.parse(payload!)) as { data: { pathname: string } };
      const data = documents.get(request.data.pathname);
      const result = { ok: true, envelope: data ? { updatedAt, data } : null };
      await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
        body: serverResult(result) });
    });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const html = page.locator("html");
    await expect(html).toHaveClass(/dark/);
    await expect(page.getByTestId("balance")).toHaveText("₮812,000");
    await expect(page.locator(".budget")).toContainText("64%");
    await expect(page.locator(".flows")).toContainText("₮860,000");
    await expect(page.locator(".chart-total strong")).toHaveText("₮411,000");
    await expect(page.locator(".chart .recharts-area-curve")).toBeVisible();
    await expect(page.locator(".recent .list-row")).toHaveCount(5);
    await expect(page.locator(".recent .list-row").nth(1)).toContainText("Такси");
    await expect(page.locator(".soon .list-row")).toHaveCount(4);
    await expect(page.locator(".soon .list-row").first()).toContainText("Маргааш");
    await expect(page.getByRole("link", { name: "Төсөв засах" })).toHaveAttribute("href", "/spend/settings");
    for (const width of [1440, 1081, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 960 });
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: "overflow at " + width }).toBeLessThanOrEqual(width);
      await page.screenshot({ path: "test-results/overview-" + width + ".png", fullPage: true });
    }
    const details = page.getByRole("dialog", { name: "Гүйлгээний мэдээлэл" });
    await page.locator(".recent .list-row").first().tap();
    await expect(details).toContainText("₮812,000");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Очих хуудас хайх" }).fill("Такси");
    await expect(page.getByRole("option").first()).toContainText("Такси");
    await page.keyboard.press("Enter");
    await expect(details).toContainText("₮72,000");
    await page.keyboard.press("Escape");
    await expect(details).not.toBeVisible();
    await page.getByRole("button", { name: "Үлдэгдэл нуух" }).click();
    await expect(page.locator(".balance")).not.toContainText("812,000");
    await expect(page.locator(".balance")).not.toContainText("860,000");
    await page.getByRole("button", { name: "Үлдэгдэл харуулах" }).click();
    for (const days of [14, 30]) {
      await page.getByLabel("Графикийн хугацаа").selectOption(String(days));
      await expect(page.locator(".chart li")).toHaveCount(days);
      await expect(page.locator(".chart-total strong")).toHaveText("₮462,000");
    }
    await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих" }).click();
    await page.reload();
    await expect(html).toHaveClass(/light/);
    await expect(page.getByTestId("balance")).toHaveText("₮812,000");
    await page.setViewportSize({ width: 1280, height: 880 });
    await page.screenshot({ path: "test-results/overview-light.png", fullPage: true });
    await page.getByRole("button", { name: "Бараан горимд шилжих" }).click();
    await expect(html).toHaveClass(/dark/);
    await page.locator("aside").getByRole("link", { name: "Гүйлгээ", exact: true }).click();
    await expect(page.locator(".expense-missing")).toHaveText("Бүртгэлгүй дүн · ₮125");
    await expect(page.locator(".expense-item").filter({ hasText: "Өдрийн хоол" }).first()).toContainText("Бүртгэлгүй дүн");
    await page.locator("aside").getByRole("link", { name: "Тайлан", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Дүн шинжилгээ", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 780 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("an empty account never presents a fabricated balance or a budget percentage", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("balance")).toHaveText("—");
    await expect(page.locator(".balance-source")).toContainText("хараахан бүртгэгдээгүй");
    await expect(page.locator(".donut strong")).toHaveText("—");
    await expect(page.locator(".recent")).toContainText("Гүйлгээ бүртгэгдээгүй байна.");
    await expect(page.locator(".soon")).toContainText("Хүлээгдэж буй төлбөр алга.");
  });
});

test("switching hydrated finance pages needs no auth or document round trip", async ({ page, context }) => {
  // An established account already saved the one-time savings reminder start month.
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("loadPlannerStateFromBlob")) return route.fallback();
    const settings = { ...createDefaultSettings(), reminderStartMonth: "2026-12" };
    await route.fulfill({ headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult({ ok: true, envelope: { updatedAt: "2026-12-01T00:00:00Z", settings } }) });
  });
  await page.goto("/spend/transactions");
  await expect(page.getByRole("heading", { name: "Гүйлгээ", exact: true })).toBeVisible();
  const sidebar = page.locator("aside");
  await expect(sidebar.getByRole("link", { name: "Зарлага", exact: true })).toBeVisible();
  await expect(page.locator("main nav[aria-label='Санхүү']")).toHaveCount(0);
  // Let the initial foreground sync (including the savings planner) finish first.
  await page.waitForLoadState("networkidle");
  const reads: string[] = [];
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (/getAuthStatus|loadJsonBlob|loadPlannerStateFromBlob|savePlannerStateToBlob|saveJsonBlob/.test(name)) reads.push(name);
    await route.fallback();
  });
  for (const name of ["Тайлан", "Зарлага", "Хадгаламж", "Зээл", "Төлбөрүүд", "Гүйлгээ"]) {
    await sidebar.getByRole("link", { name, exact: true }).click();
    await expect(sidebar.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("main .data-loading:not(.data-loading-compact)")).toHaveCount(0);
  }
  expect(reads).toEqual([]);
  await context.clearCookies();
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
});
