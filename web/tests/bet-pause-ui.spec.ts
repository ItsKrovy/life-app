import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { PauseSavingsAction, PauseSavingsState } from "../src/modules/spend/lib/pause-savings";

test("the quiet pause can finish and save an optional check-in offline", async ({ page, context }) => {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102",
    httpOnly: true,
  }]);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let moneyRequests = 0;
  await context.route("**/_serverFn/**", async (route) => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (name.includes("pause-savings.functions")) moneyRequests++;
    await route.continue();
  });

  await page.clock.install();
  await page.goto("/spend/pause");
  const heading = page.getByRole("heading", { name: "Түр завсарлая" });
  const timer = page.getByRole("timer");
  await expect(heading).toBeVisible();
  await expect(page.getByRole("link", { name: "Зарлагын тойм", exact: true })).toBeEnabled();
  await expect(timer).toBeVisible();
  await expect(page.getByRole("button", { name: "Үргэлжлүүлэх", exact: true })).toBeEnabled();
  await expect(page.getByText("Энэ бооцоо хожсон уу?")).toHaveCount(0);
  await context.setOffline(true);

  await page.clock.fastForward(301_000);
  await page.getByRole("button", { name: "Бооцоо тавих хүсэл хэвээр байна" }).click();
  await page.getByRole("button", { name: "Дахин завсарлах" }).click();
  await expect(timer).toBeVisible();
  await page.getByRole("button", { name: "Үргэлжлүүлэх", exact: true }).click();
  await page.getByRole("button", { name: "Мөнгөө өөртөө үлдээх" }).click();
  await page.getByRole("button", { name: "Үгүй", exact: true }).click();
  await expect(page.getByText("Хариултыг энэ төхөөрөмж дээр хадгаллаа.")).toBeVisible();
  await page.getByText("Сүүлийн 14 хоногийн хувийн тэмдэглэл").click();
  await expect(page.getByText("Хариулсан 1 удаагаас 0 удаа бооцоо тавьсан.")).toBeVisible();
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem("life:bet-pause-check-ins-v1") ?? "[]"));
  expect(local).toMatchObject([{ bet: false }]);
  expect(moneyRequests).toBe(0);
  expect(errors).toEqual([]);
});

test("the savings link uses the preset capped to the available money", async ({ page, context }) => {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102",
    httpOnly: true,
  }]);
  await context.addInitScript(() => {
    localStorage.setItem("life:bet-pause-savings-v1", JSON.stringify({ accountId: "rainy-day", amount: "5000" }));
  });
  const requests: PauseSavingsAction[] = [];
  const state: PauseSavingsState = { accounts: [{ id: "rainy-day", name: "Rainy day" }], available: 2_000, hold: null, receipts: [] };
  await context.route("**/_serverFn/**", async (route) => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("pause-savings.functions")) return route.continue();
    let result: { ok: boolean } | PauseSavingsState = state;
    const payload = route.request().postData();
    if (payload) {
      const { data: action } = fromJSON(JSON.parse(payload)) as { data: PauseSavingsAction };
      requests.push(action);
      if (action.action === "reserve") {
        state.hold = { ...action, status: "pending", createdAt: new Date().toISOString() };
        state.available = 0;
      } else if (action.action === "cancel") {
        state.hold = null;
        state.available = 2_000;
      }
      result = { ok: true };
    }
    await route.fulfill({
      status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });

  await page.goto("/spend/pause?view=savings");
  await expect(page.getByRole("heading", { name: "Хадгаламжид нөөцлөх" })).toBeVisible();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await page.getByRole("button", { name: /нөөцлөх$/ }).click();
  await expect(page.getByText(/Нөөцөлсөн дүн · .*Rainy day/)).toBeVisible();
  expect(requests).toMatchObject([{ action: "reserve", accountId: "rainy-day", amount: 2_000 }]);
  await page.getByRole("button", { name: "Нөөцийг цуцлах" }).click();
  await expect(page.getByText("Нөөцөлсөн дүнг чөлөөллөө.")).toBeVisible();
  expect(requests[1]).toMatchObject({ action: "cancel", id: requests[0].id });
});

