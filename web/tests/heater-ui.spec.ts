import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule, type HeaterSchedule } from "../src/modules/status/lib/schedule";

test.use({ timezoneId: "America/New_York" });

test("heater rows show inline OFF gaps and a live current period across cycles and local midnight", async ({ context, page }) => {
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
  await expect(summary.getByRole("list")).toHaveCount(0);
  const timetable = page.getByRole("list", { name: "Daily heater schedule" });
  await expect(timetable.getByRole("listitem")).toHaveCount(3);
  await expect(timetable.getByRole("group", { name: "OFF gap" })).toHaveCount(2);
  await expect(timetable.getByRole("listitem").first().getByRole("group", { name: "OFF gap" })).toHaveText("OFF00:30–07:106h 40min");
  const active = page.locator('[aria-current="time"]');
  await expect(active).toHaveCount(1);
  await expect(active).toContainText("08:05–23:45");
  await expect(active).toContainText("Right now");
  const progress = page.getByRole("progressbar");
  await expect(progress).toHaveAccessibleName("Current OFF gap");
  await expect(progress).toHaveAttribute("aria-valuenow", "25");
  expect(writes).toBe(0);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`heater-${width}.png`), fullPage: true });
  }
  await page.getByRole("button", { name: "Use light theme", exact: true }).click();
  await page.screenshot({ path: test.info().outputPath("heater-light.png"), fullPage: true });
  await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
  // The local clock moves the marker at the exact ON/OFF boundary without saving.
  await page.clock.setSystemTime(new Date("2026-09-29T07:09:59+08:00"));
  await page.clock.runFor(1000);
  await expect(active).toHaveCount(1);
  await expect(active.getByLabel("Range 2 ON time")).toHaveValue("07:10");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await page.clock.setSystemTime(new Date("2026-09-29T07:37:29+08:00"));
  await page.clock.runFor(1000);
  await expect(progress).toHaveAccessibleName("Current ON period");
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  await active.screenshot({ path: test.info().outputPath("heater-on-progress.png"), animations: "disabled" });
  await page.clock.setSystemTime(new Date("2026-09-29T08:04:59+08:00"));
  await page.clock.runFor(1000);
  await expect(active).toContainText("08:05–23:45");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await page.clock.setSystemTime(new Date("2026-09-29T12:00:00+08:00"));
  await page.clock.runFor(1000);
  expect(writes).toBe(0);

  await page.getByLabel("Range 2 OFF time").fill("08:35");
  await expect(summary).toContainText("1h 40min");
  await expect(active).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  await expect(timetable.getByRole("group", { name: "OFF gap" }).last()).toContainText("08:35–23:45");
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(summary).toContainText("2h 10min");
  await expect(active).toContainText("08:35–23:45");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(1);
  await page.reload();
  await expect(summary).toContainText("2h 10min");

  // One remaining run has a single continuous OFF gap through midnight.
  await page.getByRole("button", { name: "Remove range 3", exact: true }).click();
  await page.getByRole("button", { name: "Remove range 1", exact: true }).click();
  await expect(timetable.getByRole("group", { name: "OFF gap" })).toHaveText("OFF08:35–07:10 (next day)22h 35min");
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(active).toContainText("08:35–07:10 (next day)");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(2);

  const resumeAt = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(new Date("2026-09-29T00:00:00+08:00"));
  await page.clock.runFor(1000);
  await expect(progress).toHaveAttribute("aria-valuenow", "68");
  await page.clock.setSystemTime(new Date(resumeAt + 1000));
  await page.clock.runFor(1000);

  // A new repeating cycle starts at 23:45 Ulaanbaatar, 11:45 on this device.
  await page.getByLabel("Schedule type").selectOption("repeat");
  await page.getByLabel(/Known ON start time/).fill("2026-09-29T11:45");
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(summary.locator("dd").first()).toHaveText("15min");
  const cycles = page.getByRole("list", { name: "Today's heater timetable" });
  await expect(cycles).toContainText("23:45–24:00");
  await expect(active).toContainText("OFF");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(3);
  await page.clock.fastForward(12 * 60 * 60 * 1000);
  await expect(summary.locator("dd").first()).toHaveText("4h");
  await expect(summary).toContainText("Sep 30, 2026");
  await expect(active).toContainText("ON");
  await expect(active).toContainText("00:00–00:15");
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  expect(writes).toBe(3);

  await page.getByLabel("Enable schedule").uncheck();
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await expect(active).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  await expect(summary.locator("dd").first()).toHaveText("0min");
  await page.clock.runFor(600);
  await expect.poll(() => writes).toBe(4);
  expect(errors).toEqual([]);
});
