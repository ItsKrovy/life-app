import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { normalizeAppData } from "../src/modules/spend/lib/appData";
import { applySms } from "../src/modules/spend/lib/sms";
import { createDefaultAppData, type AppData } from "../src/modules/spend/types";

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("Playground calendar shows exact bank snapshots, carries quiet days, and refreshes without writes", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud = createDefaultAppData();
  const receive = (date: string, direction: "credited" | "debited", amount: number, balance: number) => {
    cloud = applySms(cloud,
      `110*****02 has been ${direction} with ${amount.toFixed(2)}. Date: ${date}. Remarks: TEST Balance: ${balance.toFixed(2)},`,
      new Date(`${date}T04:00:00Z`)).data;
  };
  receive("2026-09-30", "credited", 10_000.10, 110_000.67);
  receive("2026-10-26", "debited", 2_000.10, 108_000.57);
  receive("2026-10-26", "credited", 5_000.25, 113_000.82);
  cloud = normalizeAppData({ ...cloud, updatedAt: "2026-10-27T04:00:00Z" });
  const writes: string[] = [];
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: AppData } } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true,
      envelope: request?.data.pathname === "spend/data.json" ? { updatedAt: cloud.updatedAt, data: cloud } : null };
    else if (name.includes("saveJsonBlob")) {
      writes.push(request?.data.pathname ?? "");
      result = { ok: true, updatedAt: request?.data.value?.updatedAt, value: request?.data.value };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-10-27T04:00:00Z") });
  await page.goto("/spend/what-if");
  const calendar = page.getByRole("region", { name: "Захидалтын календарь", exact: true });
  const snapshot = calendar.getByRole("region", { name: "Төлбөрийн дүрс", exact: true });
  await expect(calendar.getByRole("heading", { name: "2026 оны 10-р сар" })).toBeVisible();
  await expect(snapshot).toContainText("113,000.82");
  await expect(snapshot).toContainText("Урьдчилан авчрах");
  await expect(snapshot).toContainText("2026.10.26 дээр 12:00");
  await expect(calendar.getByRole("button", { name: /^2026\.10\.28, лхагва гараг/ })).toBeDisabled();
  await expect(calendar.getByRole("button", { name: "Дараа сар", exact: true })).toBeDisabled();
  await calendar.getByRole("button", { name: /^2026\.10\.26, даваа гараг/ }).click();
  await expect(snapshot).toContainText("Өдрийн сүүлчийн банкны тайлан");
  await expect(snapshot).toContainText("5,000.25");
  await expect(snapshot).toContainText("2,000.1");
  await expect(snapshot.locator("dd").last()).toHaveText("2");
  await calendar.getByRole("button", { name: /^2026\.10\.01, пүрэв гараг/ }).click();
  await expect(snapshot).toContainText("110,000.67");
  await expect(snapshot).toContainText("Урьдчилан авчрах");
  await calendar.getByRole("button", { name: "Өмнөх сар", exact: true }).click();
  await expect(calendar.getByRole("heading", { name: "2026 оны 9-р сар" })).toBeVisible();
  await expect(snapshot).toContainText("Энэ өдрийн хувьд банкны үлдэгдэл бүртгэгдээгүй.");
  await calendar.getByRole("button", { name: "Өнөөдөр", exact: true }).click();
  await expect(calendar.getByRole("button", { name: /^2026\.10\.27, мягмар гараг/ })).toHaveAttribute("aria-pressed", "true");
  receive("2026-10-27", "debited", 1000, 112_000.82);
  cloud = normalizeAppData({ ...cloud, updatedAt: "2026-10-27T04:01:00Z" });
  await page.evaluate(async () => {
    const path = "/src/lib/sync-registry.ts";
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["spend/data.json"]);
  });
  await expect(snapshot).toContainText("112,000.82");
  await expect(snapshot).toContainText("Банкны сүүлийн үеийн тайлан");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px overflow`).toBe(true);
  }
  await calendar.screenshot({ path: "/tmp/life-balance-calendar-desktop.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await calendar.screenshot({ path: "/tmp/life-balance-calendar-mobile.png" });
  await page.clock.runFor(1500);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});
