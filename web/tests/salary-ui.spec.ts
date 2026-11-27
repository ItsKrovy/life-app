import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { FinanceData } from "../src/modules/finance/lib/store";
import type { SalaryLogs } from "../src/modules/spend/lib/salary-logs";
import type { Version } from "../src/lib/storage-protocol";

test("salary uses the daily cached buy rate on desktop and mobile", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  const data = { version: 1, updatedAt: "2026-10-11T00:00:00.000Z", bills: [], payments: [] };
  const rate = { baseCurrency: "USD", quoteCurrency: "MNT", rate: "3597", rateType: "non_cash_sell", provider: "golomt", rateDate: "2026-10-11", fetchedAt: "2026-10-11T00:00:00.000Z" };
  const old = { ...data, fxStatus: { rates: [rate], lastSuccessfulRefreshAt: rate.fetchedAt, isStale: false, staleDays: 0,
    incomeRate: { ...rate, rateType: "non_cash_buy", rate: "3500" },
  } };
  await context.addInitScript(({ data, old }) => {
    localStorage.setItem("life:subscriptions-v1", JSON.stringify(data));
    localStorage.setItem("life:bill-estimates-v1", JSON.stringify({ input: JSON.stringify(data), value: old }));
  }, { data, old });
  let requests = 0;
  const tdbRate = { ...rate, provider: "tdb" };
  let incomeRate: unknown = { ...tdbRate, rateType: "non_cash_buy", rate: "3587" };
  let today = "2026-10-11";
  await page.clock.setFixedTime(new Date(`${today}T04:00:00Z`));
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/subscriptions/lib/fx.functions")) { await route.continue(); return; }
    requests++;
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result: { retrievedAt: `${today}T04:00:00Z`, rates: [tdbRate], dailyChanges: [], incomeRate }, error: undefined, context: {} })) });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Цалингийн тооцоо" });
  await expect(card).toHaveCount(0);
  await page.goto("/finance");
  await expect(card).toHaveCount(0);
  await page.getByRole("link", { name: "Тоглоомын талбай", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Тоглоомын талбай", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Хэрэв би зарцуулбал яах вэ...?", exact: true })).toBeVisible();
  await expect(card).toContainText("Орлого exchange rate");
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("935");
  await expect(card).toContainText("$784.75 · ₮2,814,898");
  await expect(card).toContainText("TDB non-cash buy");
  expect(requests).toBeGreaterThan(0);
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("0");
  await expect(card).toContainText("$0.00 · ₮0");
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("-1");
  await expect(card).toContainText("Орох your earnings");
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("");
  await expect(card).toContainText("Орох your earnings");
  await page.setViewportSize({ width: 390, height: 844 });
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("935");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/life-salary-mobile.png", fullPage: true });
  incomeRate = null;
  const firstDayRequests = requests;
  await page.reload();
  await expect(card).toContainText("TDB non-cash buy");
  expect(requests).toBe(firstDayRequests);
  today = "2026-10-12";
  await page.clock.setFixedTime(new Date(`${today}T04:00:00Z`));
  await page.reload();
  await expect(card).toContainText("USD бэлэн бус худалдан авалтын ханш байхгүй.");
  await card.getByLabel("YouTube-ийн орлого (USD)").fill("935");
  await expect(card).toContainText("$784.75");
  await expect(card).not.toContainText("₮2,822,746");
});

test("salary saves across pages and reloads, syncs to cloud, and preserves failed saves", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud: FinanceData | null = null;
  let writes = 0;
  let acceptWrites = true;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: FinanceData } } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true,
      envelope: request?.data.pathname === "finance/data.json" && cloud ? { data: cloud, updatedAt: cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "finance/data.json") {
      writes++;
      if (acceptWrites) {
        cloud = request.data.value!;
        result = { ok: true, value: cloud, updatedAt: cloud.updatedAt };
      } else result = { ok: false, error: "Storage unavailable" };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.goto("/spend/what-if");
  const card = page.getByRole("region", { name: "Цалингийн тооцоо" });
  const input = card.getByLabel("YouTube-ийн орлого (USD)");
  const save = card.getByRole("button", { name: "Дүн хадгалах", exact: true });
  const refresh = page.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ });
  await expect(card).not.toContainText("Ачаалж байна saved amount");
  await input.fill("935.25");
  await save.click();
  await expect(card).toContainText("Энэ төхөөрөмжид хадгаллаа.");
  expect(writes).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:finance-v1")!).youtubeEarningsUsd)).toBe(935.25);
  await refresh.click();
  await expect(card).toContainText("Дүнг синк хийлээ");
  expect(cloud!.youtubeEarningsUsd).toBe(935.25);
  await page.goto("/finance");
  await expect(card).toHaveCount(0);
  await page.getByRole("link", { name: "Тоглоомын талбай", exact: true }).click();
  await expect(input).toHaveValue("935.25");
  await input.fill("1000");
  await page.reload();
  await expect(input).toHaveValue("935.25");

  // A device with no finance cache restores the cloud value.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("life:finance-v1")) localStorage.removeItem(key);
  });
  await page.reload();
  await expect(input).toHaveValue("935.25");
  await input.fill("-1");
  await expect(save).toBeDisabled();
  await input.fill("0");
  await save.click();
  await refresh.click();
  await expect(card).toContainText("Дүнг синк хийлээ");
  expect(cloud!.youtubeEarningsUsd).toBe(0);

  acceptWrites = false;
  await input.fill("1200");
  await save.click();
  await refresh.click();
  await expect(card).toContainText("Энэ төхөөрөмж дээр хадгалагдсан · үүлтэй нийлүүлэх боломжгүй.");
  await page.reload();
  await expect(input).toHaveValue("1200");
  expect(cloud!.youtubeEarningsUsd).toBe(0);
  acceptWrites = true;
  await refresh.click();
  await expect(card).toContainText("Дүнг синк хийлээ");
  expect(cloud!.youtubeEarningsUsd).toBe(1200);

  await input.fill("");
  await card.getByRole("button", { name: "Хадгалсан дүнг арилгах" }).click();
  await refresh.click();
  await expect(card).toContainText("Дүнг синк хийлээ");
  expect(cloud!.youtubeEarningsUsd).toBeNull();
  await page.reload();
  await expect(input).toHaveValue("");
});

test("Salary Logs manually save estimates and lock actual pay", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud: { data: SalaryLogs; updatedAt: string } | null = null;
  let version: Version | null = null;
  let rate = "3587";
  const date = "2026-11-19";
  const operations = new Set<string>();
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: {
      pathname?: string; value?: SalaryLogs; context?: { operationId: string; expected: Version | null; updatedAt: string };
    } } : null;
    let result: unknown;
    if (name.includes("/subscriptions/lib/fx.functions")) {
      const incomeRate = {
        baseCurrency: "USD", quoteCurrency: "MNT", rate, rateType: "non_cash_buy",
        provider: "tdb", rateDate: date, fetchedAt: `${date}T00:00:00Z`,
      };
      result = {
        retrievedAt: new Date().toISOString(),
        rates: [{ ...incomeRate, rateType: "non_cash_sell" }],
        dailyChanges: [],
        incomeRate,
      };
    } else if (name.includes("/lib/blob.functions")) {
      const salary = request?.data.pathname === "spend/salary-logs.json";
      if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
      else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
      else if (name.includes("loadJsonBlob")) result = salary
        ? { ok: true, envelope: cloud, version }
        : { ok: true, envelope: null };
      else if (name.includes("saveJsonBlob") && salary) {
        const operation = request?.data.context;
        expect(operation?.expected).toEqual(version);
        expect(operations.has(operation!.operationId)).toBe(false);
        operations.add(operation!.operationId);
        cloud = { data: request!.data.value!, updatedAt: operation!.updatedAt };
        version = { generation: "salary-logs-test", revision: operations.size };
        result = { ok: true, value: cloud.data, updatedAt: cloud.updatedAt, version };
      }
    }
    if (!result) { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });

  await page.goto("/spend/logs");
  const nav = page.getByRole("navigation", { name: "Зарлага" });
  const links = await nav.getByRole("link").allTextContents();
  expect(links[links.indexOf("Logs") - 1]).toBe("Salary Logs");
  await nav.getByRole("link", { name: "Цалингийн бүртгэл" }).click();
  await expect(page.getByText("Төлбөрийн бичиг байхгүй байна.")).toBeVisible();
  expect(operations.size).toBe(0);

  const dialog = page.getByRole("dialog");
  const add = async (month: string, gross: string) => {
    await page.getByRole("button", { name: "Цалин нэмэх", exact: true }).click();
    await dialog.getByLabel("Төлбөрийн сар").fill(month);
    await dialog.getByLabel("Ногоон орлого (USD)").fill(gross);
  };
  const lock = async (month: string, received: string) => {
    const card = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: month }) });
    await card.getByRole("button", { name: "Рекордын цалин" }).click();
    await expect(dialog.getByRole("button", { name: "Лок цалин" })).toBeDisabled();
    await dialog.getByLabel("Ажигласан хэмжээ (MNT)").fill(received);
    await dialog.getByRole("button", { name: "Лок цалин" }).click();
    await expect(card.getByText("Бүртгэгдсэн", { exact: true })).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
  };

  await add("2026-10", "935");
  await expect(dialog).toContainText("$784.75 · ₮2,814,898");
  await dialog.getByRole("button", { name: "Цалин нэмэх" }).click();
  await expect.poll(() => operations.size).toBe(1);
  await page.getByRole("button", { name: "Засах estimate" }).click();
  await dialog.getByLabel("Ногоон орлого (USD)").fill("936");
  await dialog.getByRole("button", { name: "Цалингийн тооцоог хадгалах" }).click();
  await expect.poll(() => cloud?.data.entries[0]?.grossUsd).toBe(936);
  await lock("October 2026", "2800000.50");
  await expect.poll(() => cloud?.data.entries[0]?.receipt?.amountMnt).toBe(2800000.5);
  await add("2026-11", "1040");
  await dialog.getByRole("button", { name: "Цалин нэмэх" }).click();
  await lock("November 2026", "3000000");
  await expect.poll(() => cloud?.data.entries[1]?.receipt?.amountMnt).toBe(3000000);
  await add("2026-12", "1000");
  await dialog.getByRole("button", { name: "Цалин нэмэх" }).click();
  await expect.poll(() => cloud?.data.entries.length).toBe(3);
  await expect(page.getByText("₮5,800,000.5", { exact: true })).toBeVisible();
  await expect(page.getByText("₮2,900,000.25", { exact: true })).toBeVisible();
  await expect(page.getByText("1 цалин хүлээж байна")).toBeVisible();

  // A fresh local cache restores the locked cloud rows and the rate captured at entry.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("life:salary-logs-v1") || key === "life:bill-rates-v1") localStorage.removeItem(key);
    }
  });
  rate = "4000";
  const savedOperations = operations.size;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByText("Бүртгэгдсэн", { exact: true })).toHaveCount(2);
  await expect(page.getByText("$785.60 · ₮2,817,947")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Бүртгэл", exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(operations.size).toBe(savedOperations);
});
