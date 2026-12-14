import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { normalizeSubscriptionsData, type SubscriptionsData } from "../src/modules/subscriptions/lib/types";

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("a temporary bill discount saves, reloads, expires on the next cycle, and supports undo and removal", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  let rateReads = 0;
  let cloud = normalizeSubscriptionsData({ updatedAt: "2026-11-09T00:00:00Z", bills: [{
    id: "internet", name: "Internet", amount: 50000, currency: "MNT", category: "Internet & phone",
    frequency: "monthly", nextDue: "2026-11-09", anchorDay: 9, paused: false, autopay: false, notes: "",
    serviceWindow: { kind: "previous-calendar" },
  }] });
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: SubscriptionsData } } : null;
    let result: unknown;
    if (name.includes("getBillRates")) {
      rateReads++;
      result = { retrievedAt: `2026-11-${rateReads === 1 ? "09" : "10"}T04:00:00Z`, rates: [{
        baseCurrency: "USD", quoteCurrency: "MNT", provider: "tdb", rate: "3600",
        rateType: "non_cash_sell", rateDate: "2026-11-09", fetchedAt: "2026-11-09T00:00:00Z",
      }], dailyChanges: [], incomeRate: null };
    }
    else if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    else if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true,
      envelope: request?.data.pathname === "subscriptions/data.json" ? { updatedAt: cloud.updatedAt, data: cloud } : null };
    else if (name.includes("saveJsonBlob")) {
      if (request?.data.pathname === "subscriptions/data.json") cloud = normalizeSubscriptionsData(request.data.value);
      result = { ok: true, updatedAt: request?.data.value?.updatedAt, value: request?.data.value };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-11-09T04:00:00Z") });
  await page.goto("/subscriptions");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("heading", { name: "Таны төлбөрүүд" })).toBeVisible();
  await expect(page.getByText("10 хоногийн доторх төлбөрүүд", { exact: true })).toBeVisible();
  await expect(page.getByText("Сарын нийт төлбөр", { exact: true })).toBeVisible();
  await expect(page.getByText("Жилд 600,000₮", { exact: true })).toBeVisible();
  const billCard = page.locator("article").filter({ hasText: "Internet" });
  await expect(billCard.getByText("26/10/01 - 26/10/31", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Засах Internet", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByRole("switch", { name: "Түр зуурын хөнгөлөлт" }).click();
  await expect(dialog.getByLabel("Хямрал (%)")).toHaveValue("30");
  await expect(dialog.getByLabel("Цаг хугацаа (саяхан)")).toHaveValue("1");
  await expect(dialog.getByLabel("Бүрэн үнэ сэргэж байна")).toHaveValue("2026-12-09");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow`).toBe(true);
  }
  await dialog.getByRole("button", { name: "Төлбөр хадгалах", exact: true }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].discount).toEqual({ percent: 30, startsOn: "2026-11-09", endsOn: "2026-12-09" });
  await expect(billCard).toContainText("30% хямдралтай · үндсэн үнэ = 50,000MNT");
  await page.reload();
  await page.getByRole("button", { name: "Засах Internet", exact: true }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("switch", { name: "Түр зуурын хөнгөлөлт" })).toBeChecked();
  await expect(dialog.getByLabel("Хямрал (%)")).toHaveValue("30");
  await dialog.getByRole("button", { name: "Хаах", exact: true }).click();
  await expect(page.getByRole("button", { name: "Төлсөн гэж тэмдэглэх", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Төлбөрийн үйлдлүүд · Internet", exact: true }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "Төлсөн гэж тэмдэглэх", exact: true }).press("Enter");
  dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Бодит дүн (₮)")).toHaveValue("35000");
  await dialog.getByRole("button", { name: "Төлбөрийг баталгаажуулах", exact: true }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].nextDue).toBe("2026-12-09");
  expect(cloud.bills[0].amount).toBe(50000);
  expect(cloud.payments[0].amount).toBe(35000);
  await expect(billCard).toContainText("Хямдрал 12 сарын 9 нд дууссан · үндсэн үнэ сэргээгдсэн");
  await expect(billCard).toContainText("Эцсийн хугацаа 30 хоногийн дараа · 12 сарын 9 -нд");
  const actions = page.getByRole("button", { name: "Төлбөрийн үйлдлүүд · Internet", exact: true });
  await actions.click();
  await page.getByRole("menuitem", { name: "Үлдэгдлээс төлөх", exact: true }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].coverFromLeftoverDue).toBe("2026-12-09");
  await actions.click();
  await page.getByRole("menuitem", { name: "Үлдэгдлээс төлөх тэмдэглэгээг арилгах", exact: true }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].coverFromLeftoverDue).toBeUndefined();
  await page.getByRole("tab", { name: /Төлбөрийн түүх/ }).click();
  await page.getByRole("button", { name: "Төлбөрийг буцаах Internet хүлээсэн 2026-11-09" }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].nextDue).toBe("2026-11-09");
  await page.getByRole("tab", { name: /Санамж бичиг ·/ }).click();
  await page.getByRole("button", { name: "Засах Internet", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("switch", { name: "Түр зуурын хөнгөлөлт" }).click();
  await dialog.getByRole("button", { name: "Төлбөр хадгалах", exact: true }).click();
  await page.clock.runFor(1500);
  await expect.poll(() => cloud.bills[0].discount).toBeUndefined();
  await page.getByRole("button", { name: "Засах Internet", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Валюта · тооцоо MNT").selectOption("USD");
  await dialog.getByLabel("Анхны хэмжээ").fill("14.99");
  await dialog.getByRole("button", { name: "Төлбөр хадгалах", exact: true }).click();
  await expect(page.locator("article").filter({ hasText: "Internet" })).toContainText("53,964");
  await page.reload();
  await expect(page.locator("article").filter({ hasText: "Internet" })).toContainText("53,964");
  expect(rateReads).toBe(1);
  await page.clock.setSystemTime(new Date("2026-11-10T04:00:00Z"));
  await page.reload();
  await expect.poll(() => rateReads).toBe(2);
  expect(errors).toEqual([]);
});
