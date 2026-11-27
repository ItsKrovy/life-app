import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { defaultSchedule, type HeaterSchedule } from "../src/modules/status/lib/schedule";

test.use({ timezoneId: "America/New_York", hasTouch: true });

async function fixture(context: BrowserContext, page: Page) {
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
  await page.clock.install({ time: new Date("2026-09-29T04:00:00Z") });
  await page.goto("/status/electric-heater-schedule");
  await expect(page.getByText("Хуваарийг синк хийлээ", { exact: true })).toBeVisible();
  return { get cloud() { return cloud; }, get writes() { return writes; } };
}

test.describe("heater grid with a mouse", () => {
  test.use({ hasTouch: false });

  test("hover preserves slot colors and the green marker follows scheduled heating", async ({ context, page }) => {
    const state = await fixture(context, page);
    const slots = page.getByRole("group", { name: "Халаагуурын 15 минутын нүднүүд" });
    const partial = slots.getByRole("button", { name: /^07:00–/ });
    const on = slots.getByRole("button", { name: "07:15–07:30" });
    const off = slots.getByRole("button", { name: "06:45–07:00" });
    const colors = (slot: typeof on) => slot.evaluate(button => {
      const { backgroundColor, color } = getComputedStyle(button);
      return { backgroundColor, color };
    });

    for (const theme of ["dark", "light"]) {
      if (theme === "light") await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих", exact: true }).click();
      for (const slot of [partial, on, off]) {
        await page.mouse.move(0, 0);
        const resting = await colors(slot);
        await slot.hover();
        expect(await colors(slot)).toEqual(resting);
      }
    }

    const marker = partial.locator("span");
    const green = "oklch(0.765 0.177 163.223)";
    await page.clock.setSystemTime(new Date("2026-09-29T07:09:00+08:00"));
    await page.clock.runFor(1000);
    await expect(partial).toHaveAttribute("aria-current", "time");
    await expect(marker).toHaveCSS("background-color", (await colors(partial)).color);

    await page.clock.setSystemTime(new Date("2026-09-29T07:10:00+08:00"));
    await page.clock.runFor(1000);
    await expect(marker).toHaveCSS("background-color", green);

    await page.clock.setSystemTime(new Date("2026-09-29T07:15:00+08:00"));
    await page.clock.runFor(1000);
    await expect(marker).toHaveCSS("background-color", (await colors(partial)).color);
    await expect(on.locator("span")).toHaveCSS("background-color", green);
    expect(state.writes).toBe(0);
  });
});

test("daily grid toggles with touch and keyboard, preserves exact times, and saves shared periods", async ({ context, page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await fixture(context, page);
  const plan = page.getByRole("region", { name: "Өдрийн халаагуурын хуваарь" });
  const slots = plan.getByRole("group", { name: "Халаагуурын 15 минутын нүднүүд" });
  const slot = (start: string) => slots.getByRole("button", { name: new RegExp(`^${start}–`) });
  const save = page.getByRole("button", { name: "Хуваарь хадгалах", exact: true });
  await expect(slots.getByRole("button")).toHaveCount(96);
  await expect(slots.locator('[aria-current="time"]')).toHaveAccessibleName("12:00–12:15");
  await expect(plan).toContainText("1 цаг 40 мин");
  await expect(page.getByLabel("Хуваарийн төрөл")).toBeHidden();
  await expect(save).toBeDisabled();

  for (const [width, columns] of [[320, 2], [390, 3], [1024, 6], [1440, 8]]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await slots.evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length)).toBe(columns);
    await page.screenshot({ path: testInfo.outputPath(`heater-grid-${width}.png`), fullPage: true });
  }
  const card = page.getByRole("heading", { name: "Халаагуурын хуваарь" }).locator("xpath=ancestor::section[1]");
  const cardWidth = await card.evaluate(section => section.getBoundingClientRect().width);
  const contentWidth = await page.getByRole("main").evaluate(main => {
    const style = getComputedStyle(main);
    return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
  expect(cardWidth).toBeCloseTo(contentWidth, 0);
  expect((await slot("00:00").boundingBox())?.height).toBe(44);
  await slot("00:00").focus();
  await page.keyboard.press("ArrowDown");
  await expect(slot("08:00")).toBeFocused();
  await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("heater-grid-light.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(slot("23:45")).toHaveAttribute("aria-pressed", "true");
  await slot("23:45").tap();
  await expect(slot("23:45")).toHaveAttribute("aria-pressed", "false");
  await expect(slot("00:00")).toHaveAttribute("aria-pressed", "true");

  await expect(slot("07:00")).toHaveAttribute("aria-pressed", "mixed");
  await slot("07:00").focus();
  await page.keyboard.press("Space");
  await expect(slot("07:00")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await expect(slot("10:00")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(slot("10:15")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(slot("10:15")).toHaveAttribute("aria-pressed", "true");
  await expect(slot("08:00")).toHaveAttribute("aria-pressed", "mixed");
  await expect(plan).toContainText("1 цаг 50 мин");
  expect(state.writes).toBe(0);

  await save.click();
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(1);
  expect(state.cloud.periods).toEqual([
    { start: "00:00", end: "00:30" }, { start: "07:00", end: "08:05" }, { start: "10:15", end: "10:30" },
  ]);
  await page.reload();
  await expect(plan).toContainText("1 цаг 50 мин");
  await page.getByRole("button", { name: "Бүгдийг арилгах", exact: true }).click();
  await expect(plan).toContainText("0 хугацаа");
  await expect(slot("00:00")).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Өөрчлөлт буцаах", exact: true }).click();
  await expect(plan).toContainText("1 цаг 50 мин");
  await expect(save).toBeDisabled();
  expect(state.writes).toBe(1);
  expect(errors).toEqual([]);
});

test("advanced heater rows show inline OFF gaps and a live current period across cycles and local midnight", async ({ context, page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await fixture(context, page);
  await page.getByText("Нарийвчилсан тохиргоо", { exact: true }).click();
  const summary = page.getByRole("region", { name: "Өдрийн хуваарийн тойм" });
  await expect(summary).toContainText("1 цаг 40 мин");
  await expect(summary).toContainText("22 цаг 20 мин");
  await expect(summary.getByRole("list")).toHaveCount(0);
  const timetable = page.getByRole("list", { name: "Халаагуурын өдрийн хуваарь" });
  await expect(timetable.getByRole("listitem")).toHaveCount(3);
  await expect(timetable.getByRole("group", { name: "Унтраалттай хугацаа" })).toHaveCount(2);
  await expect(timetable.getByRole("listitem").first().getByRole("group", { name: "Унтраалттай хугацаа" })).toHaveText("Унтраах00:30–07:106 цаг 40 мин");
  const active = page.locator('details [aria-current="time"]');
  await expect(active).toHaveCount(1);
  await expect(active).toContainText("08:05–23:45");
  await expect(active).toContainText("Яг одоо");
  const progress = page.getByRole("progressbar");
  await expect(progress).toHaveAccessibleName("Халаагуур унтрах хугацаа");
  await expect(progress).toHaveAttribute("aria-valuenow", "25");
  expect(state.writes).toBe(0);
  // The local clock moves the marker at the exact ON/OFF boundary without saving.
  await page.clock.setSystemTime(new Date("2026-09-29T07:09:59+08:00"));
  await page.clock.runFor(1000);
  await expect(active).toHaveCount(1);
  await expect(active.getByLabel("2-р мужийн асаах цаг")).toHaveValue("07:10");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await page.clock.setSystemTime(new Date("2026-09-29T07:37:29+08:00"));
  await page.clock.runFor(1000);
  await expect(progress).toHaveAccessibleName("Халаагуур асах хугацаа");
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  await active.screenshot({ path: testInfo.outputPath("heater-on-progress.png"), animations: "disabled" });
  await page.clock.setSystemTime(new Date("2026-09-29T08:04:59+08:00"));
  await page.clock.runFor(1000);
  await expect(active).toContainText("08:05–23:45");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await page.clock.setSystemTime(new Date("2026-09-29T12:00:00+08:00"));
  await page.clock.runFor(1000);
  expect(state.writes).toBe(0);

  await page.getByLabel("2-р мужийн унтраах цаг").fill("08:35");
  await expect(summary).toContainText("1 цаг 40 мин");
  await expect(active).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  await expect(timetable.getByRole("group", { name: "Унтраалттай хугацаа" }).last()).toContainText("08:35–23:45");
  await page.getByRole("button", { name: "Хуваарь хадгалах", exact: true }).click();
  await expect(summary).toContainText("2 цаг 10 мин");
  await expect(active).toContainText("08:35–23:45");
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(1);
  await page.reload();
  await page.getByText("Нарийвчилсан тохиргоо", { exact: true }).click();
  await expect(summary).toContainText("2 цаг 10 мин");

  // One remaining run has a single continuous OFF gap through midnight.
  await page.getByRole("button", { name: "Цагийн муж хасах 3", exact: true }).click();
  await page.getByRole("button", { name: "Цагийн муж хасах 1", exact: true }).click();
  await expect(timetable.getByRole("group", { name: "Унтраалттай хугацаа" })).toHaveText("Унтраах08:35–07:10 (маргааш)22 цаг 35 мин");
  await page.getByRole("button", { name: "Хуваарь хадгалах", exact: true }).click();
  await expect(active).toContainText("08:35–07:10 (маргааш)");
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(2);

  const resumeAt = await page.evaluate(() => Date.now());
  await page.clock.setSystemTime(new Date("2026-09-29T00:00:00+08:00"));
  await page.clock.runFor(1000);
  await expect(progress).toHaveAttribute("aria-valuenow", "68");
  await page.clock.setSystemTime(new Date(resumeAt + 1000));
  await page.clock.runFor(1000);

  // A new repeating cycle starts at 23:45 Ulaanbaatar, 11:45 on this device.
  await page.getByLabel("Хуваарийн төрөл").selectOption("repeat");
  await page.getByLabel(/Эхлэх цаг/).fill("2026-09-29T11:45");
  await page.getByRole("button", { name: "Хуваарь хадгалах", exact: true }).click();
  await expect(summary.locator("dd").first()).toHaveText("15 мин");
  const cycles = page.getByRole("list", { name: "Өнөөдрийн халаагуурын хуваарь" });
  await expect(cycles).toContainText("23:45–24:00");
  await expect(active).toContainText("Унтраалттай");
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(3);
  await page.clock.fastForward(12 * 60 * 60 * 1000);
  await expect(summary.locator("dd").first()).toHaveText("4 цаг");
  await expect(summary).toContainText("2026 оны 9-р сарын 30");
  await expect(active).toContainText("Асаалттай");
  await expect(active).toContainText("00:00–00:15");
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  expect(state.writes).toBe(3);

  await page.getByLabel("Хуваарийг идэвхжүүлэх").uncheck();
  await page.getByRole("button", { name: "Хуваарь хадгалах", exact: true }).click();
  await expect(active).toHaveCount(0);
  await expect(progress).toHaveCount(0);
  await expect(summary.locator("dd").first()).toHaveText("0 мин");
  await page.clock.runFor(600);
  await expect.poll(() => state.writes).toBe(4);
  expect(errors).toEqual([]);
});
