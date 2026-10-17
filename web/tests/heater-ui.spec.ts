import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule, type HeaterSchedule } from "../src/modules/status/lib/schedule";

test.use({ timezoneId: "America/New_York" });

test("heater totals and OFF gaps follow saved ranges, repeat cycles and local midnight", async ({ context, page }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud: HeaterSchedule = { ...defaultSchedule(), updatedAt: "2026-09-29T00:00:00Z", periods: [
    { start: "23:45", end: "00:15" }, { start: "00:00", end: "00:30" }, { start: "07:10", end: "08:05" },
  ] };
  let writes = 0;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: HeaterSchedule } } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true, envelope: request?.data.pathname === "status/data.json" ? { data: cloud, updatedAt: cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "status/data.json") {
      writes++;
      cloud = request.data.value!;
      result = { ok: true, value: cloud, updatedAt: cloud.updatedAt };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-09-29T04:00:00Z") });
  await page.goto("/status/electric-heater-schedule");
  const summary = page.getByRole("region", { name: "Daily heater summary" });
  await expect(summary).toContainText("1h 40min");
  await expect(summary).toContainText("22h 20min");
  const timetable = summary.getByRole("list");
  await expect(timetable.getByRole("listitem")).toHaveCount(5);
  await expect(timetable.getByRole("listitem").nth(1)).toHaveText("OFF00:30–07:106h 40min");
  expect(writes).toBe(0);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByLabel("Range 3 OFF time").fill("08:35");
  await expect(summary).toContainText("1h 40min");
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(summary).toContainText("2h 10min");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(1);
  await page.reload();
  await expect(summary).toContainText("2h 10min");

  // A new repeating cycle starts at 23:45 Ulaanbaatar, 11:45 on this device.
  await page.getByLabel("Schedule type").selectOption("repeat");
  await page.getByLabel(/Known ON start time/).fill("2026-09-29T11:45");
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(summary.locator("dd").first()).toHaveText("15min");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(2);
  await page.clock.fastForward(12 * 60 * 60 * 1000);
  await expect(summary.locator("dd").first()).toHaveText("4h");
  await expect(summary).toContainText("Sep 30, 2026");
  expect(writes).toBe(2);
  expect(errors).toEqual([]);
});
