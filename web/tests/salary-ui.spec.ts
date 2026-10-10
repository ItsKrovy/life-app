import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { toCrossJSON } from "seroval";

test("salary upgrades the Bills cache and uses buy instead of sell on desktop and mobile", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  const data = { version: 1, updatedAt: "2026-10-11T00:00:00.000Z", bills: [], payments: [] };
  const rate = { baseCurrency: "USD", quoteCurrency: "MNT", rate: "3597", rateType: "non_cash_sell", provider: "golomt", rateDate: "2026-10-11", fetchedAt: "2026-10-11T00:00:00.000Z" };
  const old = { ...data, fxStatus: { rates: [rate], lastSuccessfulRefreshAt: rate.fetchedAt, isStale: false, staleDays: 0 } };
  await context.addInitScript(({ data, old }) => {
    localStorage.setItem("life:subscriptions-v1", JSON.stringify(data));
    localStorage.setItem("life:bill-estimates-v1", JSON.stringify({ input: JSON.stringify(data), value: old }));
  }, { data, old });
  let requests = 0;
  let incomeRate: unknown = { ...rate, rateType: "non_cash_buy", rate: "3587" };
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/subscriptions/lib/fx.functions")) { await route.continue(); return; }
    requests++;
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result: { ...old, fxStatus: { ...old.fxStatus, incomeRate } }, error: undefined, context: {} })) });
  });
  await page.goto("/");
  const card = page.getByRole("region", { name: "Salary estimate" });
  await expect(card).toContainText("Income exchange rate");
  await card.getByLabel("YouTube earnings (USD)").fill("935");
  await expect(card).toContainText("$784.75 · ₮2,814,898");
  await expect(card).toContainText("non-cash buy");
  expect(requests).toBeGreaterThan(0);
  await card.getByLabel("YouTube earnings (USD)").fill("0");
  await expect(card).toContainText("$0.00 · ₮0");
  await card.getByLabel("YouTube earnings (USD)").fill("-1");
  await expect(card).toContainText("Enter your earnings");
  await card.getByLabel("YouTube earnings (USD)").fill("");
  await expect(card).toContainText("Enter your earnings");
  await page.setViewportSize({ width: 390, height: 844 });
  await card.getByLabel("YouTube earnings (USD)").fill("935");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/life-salary-mobile.png", fullPage: true });
  incomeRate = null;
  await page.reload();
  await expect(card).toContainText("USD non-cash buy rate unavailable.");
  await card.getByLabel("YouTube earnings (USD)").fill("935");
  await expect(card).toContainText("$784.75");
  await expect(card).not.toContainText("₮2,822,746");
});
