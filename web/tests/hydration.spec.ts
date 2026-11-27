import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { toCrossJSON } from "seroval";

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("home hydrates with a different browser clock and updates at local midnight", async ({ context, page }) => {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102",
    httpOnly: true,
  }]);
  // Keep the test independent of cloud storage and exchange-rate services.
  await page.route("**/_serverFn/**", async (route) => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: false, connected: false };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) {
      result = { configured: false, connected: false };
    } else if (name.includes("/subscriptions/lib/fx.functions")) {
      result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    } else {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });
  const hydrationErrors: string[] = [];
  const recordError = (message: string) => {
    if (/hydrat|server rendered|#418/i.test(message)) hydrationErrors.push(message);
  };
  page.on("pageerror", (error) => recordError(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") recordError(message.text());
  });
  // The browser is years ahead of the server, at 23:59:30 in Ulaanbaatar.
  await page.clock.install({ time: new Date("2030-01-01T15:59:30Z") });
  await page.goto("/");
  const header = page.locator(".v2-home > .life-page-header");
  await expect(header).toContainText("1-р сарын 1, мягмар гараг");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText("Оройн мэнд.");
  expect(hydrationErrors).toEqual([]);

  await page.clock.runFor(60_000);
  await expect(header).toContainText("1-р сарын 2, лхагва гараг");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText("Өглөөний мэнд.");

  await page.reload();
  await expect(header).toContainText("1-р сарын 2, лхагва гараг");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText("Өглөөний мэнд.");
  expect(hydrationErrors).toEqual([]);
});
