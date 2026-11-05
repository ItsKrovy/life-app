import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule, type HeaterSchedule } from "../src/modules/status/lib/schedule";

test.use({ timezoneId: "America/New_York" });

async function fixture(context: BrowserContext, page: Page) {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  const state = {
    cloud: { ...defaultSchedule(), updatedAt: "2026-11-05T00:00:00Z", periods: [{ start: "07:00", end: "08:00" }] },
    writes: 0,
    beforeSave: null as (() => Promise<void>) | null,
  };
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: HeaterSchedule } } : null;
    let result: unknown;
    const service = { configured: true, connected: true };
    if (name.includes("getStorageStatus")) result = { blob: service, supabase: service, coordinator: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true, envelope: request?.data.pathname === "status/data.json" ? { data: state.cloud, updatedAt: state.cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "status/data.json") {
      state.writes++;
      const saved = request.data.value!;
      state.cloud = saved;
      await state.beforeSave?.();
      result = { ok: true, value: saved, updatedAt: saved.updatedAt };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.clock.install({ time: new Date("2026-11-05T04:00:00Z") });
  await page.goto("/status/electric-heater-schedule");
  await expect(page.getByText("Schedule synced", { exact: true })).toBeVisible();
  return state;
}

test("start time and alternating durations save shared ranges and preserve the draft on refresh", async ({ context, page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await fixture(context, page);
  const save = page.getByRole("button", { name: "Save schedule", exact: true });
  await page.getByRole("button", { name: "Build with durations", exact: true }).click();
  await expect(save).toBeDisabled();
  await page.getByLabel("First ON time (Ulaanbaatar)").fill("01:00");
  await page.getByLabel("ON hours", { exact: true }).fill("0");
  await page.getByLabel("ON minutes", { exact: true }).fill("45");
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  await expect(page.getByRole("group", { name: "How long should it stay OFF?" })).toBeVisible();
  await page.getByLabel("OFF hours", { exact: true }).fill("1");
  await page.getByLabel("OFF minutes", { exact: true }).fill("15");
  await page.getByRole("button", { name: "Add OFF gap", exact: true }).click();
  await expect(page.getByRole("group", { name: "How long should it stay ON?" })).toContainText("ON starts at 03:00.");
  await expect(page.getByLabel("ON minutes", { exact: true })).toHaveValue("45");
  // Enter adds the next step, rather than submitting the schedule early.
  await page.getByLabel("ON minutes", { exact: true }).press("Enter");
  const sequence = page.getByRole("list", { name: "Schedule sequence", exact: true });
  await expect(sequence.getByRole("listitem")).toHaveText(["ON01:00–01:4545min", "OFF01:45–03:001h 15min", "ON03:00–03:4545min"]);
  await page.getByRole("button", { name: "Undo last step", exact: true }).click();
  await expect(sequence.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  await page.getByLabel("Schedule type").selectOption("repeat");
  await page.getByLabel("Schedule type").selectOption("daily");
  await expect(sequence.getByRole("listitem")).toHaveCount(3);
  expect(state.writes).toBe(0);

  // A document refresh updates the live summary without discarding the builder.
  state.cloud = { ...state.cloud, updatedAt: "2026-11-05T01:00:00Z", periods: [{ start: "10:00", end: "12:00" }] };
  await page.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ }).click();
  await expect(page.getByRole("region", { name: "Daily heater summary" }).locator("dd").first()).toHaveText("2h");
  await expect(sequence.getByRole("listitem")).toHaveCount(3);
  expect(state.writes).toBe(0);

  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`heater-builder-${width}.png`), fullPage: true });
  }
  await save.click();
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(1);
  expect(state.cloud.mode).toBe("daily");
  expect(state.cloud.periods).toEqual([{ start: "01:00", end: "01:45" }, { start: "03:00", end: "03:45" }]);
  await page.reload();
  await expect(page.getByLabel("Range 1 ON time")).toHaveValue("01:00");
  await expect(page.getByLabel("Range 2 ON time")).toHaveValue("03:00");
  await expect(page.getByRole("region", { name: "Daily heater summary" }).locator("dd").first()).toHaveText("1h 30min");
  expect(state.writes).toBe(1);
  expect(errors).toEqual([]);
});

test("builder cancels safely and validates overnight durations and the daily boundary", async ({ context, page }) => {
  const state = await fixture(context, page);
  await page.getByLabel("Range 1 OFF time").fill("08:30");
  await page.getByRole("button", { name: "Build with durations", exact: true }).click();
  await page.getByRole("button", { name: "Cancel builder", exact: true }).click();
  await expect(page.getByLabel("Range 1 OFF time")).toHaveValue("08:30");
  expect(state.cloud.periods[0].end).toBe("08:00");
  await page.getByRole("button", { name: "Build with durations", exact: true }).click();
  await page.getByLabel("First ON time (Ulaanbaatar)").fill("23:30");
  await page.getByLabel("ON minutes", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/at least 1 minute/);
  await page.getByLabel("ON minutes", { exact: true }).fill("45");
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  const sequence = page.getByRole("list", { name: "Schedule sequence", exact: true });
  await expect(sequence).toContainText("23:30–00:15 (next day)");
  await page.getByLabel("OFF hours", { exact: true }).fill("23");
  await page.getByLabel("OFF minutes", { exact: true }).fill("30");
  await page.getByRole("button", { name: "Add OFF gap", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Only 23h 15min remain/);
  await expect(sequence.getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("OFF hours", { exact: true }).fill("1");
  await page.getByLabel("OFF minutes", { exact: true }).fill("15");
  await page.getByRole("button", { name: "Add OFF gap", exact: true }).click();
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  await expect(sequence.getByRole("listitem")).toHaveText(["ON23:30–00:15 (next day)45min", "OFF00:15 (next day)–01:30 (next day)1h 15min", "ON01:30 (next day)–02:15 (next day)45min"]);
  // Changing the first time recalculates all subsequent steps.
  await page.getByLabel("First ON time (Ulaanbaatar)").fill("22:30");
  await expect(sequence.getByRole("listitem")).toHaveText(["ON22:30–23:1545min", "OFF23:15–00:30 (next day)1h 15min", "ON00:30 (next day)–01:15 (next day)45min"]);
  await page.getByRole("button", { name: "Undo last step", exact: true }).click();
  await page.getByRole("button", { name: "Undo last step", exact: true }).click();
  await page.getByLabel("OFF hours", { exact: true }).fill("23");
  await page.getByLabel("OFF minutes", { exact: true }).fill("15");
  await page.getByRole("button", { name: "Add OFF gap", exact: true }).click();
  await expect(page.getByText("Your 24-hour sequence is complete.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add ON period", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(1);
  expect(state.cloud.periods).toEqual([{ start: "22:30", end: "23:15" }]);
});

test("cancel adopts an idle refresh and an in-flight save cannot erase the next draft", async ({ context, page }) => {
  const state = await fixture(context, page);
  const refresh = page.getByRole("button", { name: /Blob:.*Supabase:.*Coordinator:/ });
  const summary = page.getByRole("region", { name: "Daily heater summary" }).locator("dd").first();
  await page.getByRole("button", { name: "Build with durations", exact: true }).click();
  state.cloud = { ...state.cloud, updatedAt: "2026-11-05T01:00:00Z", periods: [{ start: "07:00", end: "09:00" }] };
  await refresh.click();
  await expect(summary).toHaveText("2h");
  await page.getByRole("button", { name: "Cancel builder", exact: true }).click();
  await expect(page.getByLabel("Range 1 OFF time")).toHaveValue("09:00");

  await page.getByLabel("Range 1 OFF time").fill("09:30");
  state.cloud = { ...state.cloud, updatedAt: "2026-11-05T02:00:00Z", periods: [{ start: "06:00", end: "07:00" }] };
  await refresh.click();
  await expect(summary).toHaveText("1h");
  await expect(page.getByLabel("Range 1 OFF time")).toHaveValue("09:30");
  expect(state.writes).toBe(0);

  let finishSave!: () => void;
  const saving = new Promise<void>(resolve => { finishSave = resolve; });
  state.beforeSave = () => saving;
  await page.getByRole("button", { name: "Save schedule", exact: true }).click();
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(1);
  await page.getByRole("button", { name: "Build with durations", exact: true }).click();
  await page.getByRole("button", { name: "Add ON period", exact: true }).click();
  finishSave();
  await expect(page.getByText("Schedule synced", { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Schedule sequence", exact: true })).toContainText("01:00–01:30");
  expect(state.cloud.periods).toEqual([{ start: "07:00", end: "09:30" }]);
  expect(state.writes).toBe(1);
});
