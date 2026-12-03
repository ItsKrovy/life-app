import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

test("betting is gone and the pause is available only from Spend settings", async ({ page, context }) => {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102",
    httpOnly: true,
  }]);
  const pauseLink = page.getByRole("link", { name: "Бооцоо тавимаар байна", exact: true });

  await page.goto("/spend/betting");
  await expect(page).toHaveURL(/\/spend$/);
  await expect(page.locator('a[href="/spend/betting"]')).toHaveCount(0);
  await expect(pauseLink).toHaveCount(0);

  await page.getByRole("button", { name: "Хэсгүүдээс хайх" }).click();
  await page.getByRole("combobox", { name: "Очих хуудас хайх" }).fill("betting");
  await expect(page.getByRole("option")).toHaveCount(0);

  await page.goto("/spend/settings");
  await expect(pauseLink).toHaveCount(1);
  await pauseLink.click();
  await expect(page).toHaveURL(/\/spend\/pause$/);
  await expect(page.getByRole("heading", { name: "Түр завсарлая" })).toBeVisible();
});
