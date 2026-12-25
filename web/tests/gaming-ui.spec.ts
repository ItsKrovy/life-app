import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect as baseExpect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import type { GamingData } from "../src/modules/gaming/lib/types";

const expect = baseExpect.configure({ timeout: 10_000 });
test.setTimeout(60_000);

async function mockPlanner(page: Page, context: BrowserContext, initial?: GamingData) {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  const state = { cloud: initial, saves: 0 };
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) return route.continue();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname: string; value?: GamingData } } : undefined;
    const gaming = request?.data?.pathname === "gaming/data.json";
    const service = { connected: true, configured: true };
    let result: unknown;
    if (name.includes("getStorageStatus")) result = { coordinator: service, blob: service, supabase: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) {
      result = { ok: true, envelope: gaming && state.cloud ? { updatedAt: state.cloud.updatedAt, data: state.cloud } : null };
    } else if (name.includes("saveJsonBlob") && gaming) {
      state.saves++;
      state.cloud = request!.data.value!;
      result = { ok: true, updatedAt: state.cloud.updatedAt, value: state.cloud };
    } else return route.continue();
    await route.fulfill({ contentType: "application/json", headers: { "x-tss-serialized": "true" },
      body: serverResult(result) });
  });
  return state;
}

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("fort rally rewards estimate resources and survive reloads and remote refreshes", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const commander = { id: "sun", name: "Sun Tzu", note: "Keep this", startedAt: null, maxedAt: null };
  const state = await mockPlanner(page, context, { version: 1, updatedAt: "2026-11-22T09:00:00Z", commanders: [commander] });
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Шагнал", exact: true })).toHaveAttribute("aria-selected", "true");

  const input = page.getByLabel("Тэмдэгдсэн цүнхүүд");
  const totals = page.locator('dl[aria-label="Farming totals"] dd');
  const resources = page.locator('dl[aria-label="Estimated resources"] dd');
  const history = page.getByRole("list", { name: "Форт раллийн түүх" });
  await expect(totals).toHaveText(["0", "0", "—"]);
  await input.fill("1.5");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Орох a positive whole number of chests.");
  for (const count of ["60", "70", "128"]) {
    await input.fill(count);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  }
  await expect(totals).toHaveText(["3", "258", "86"]);
  await expect(resources).toHaveText(["1,161,000", "580,500", "387,000", "129,000"]);
  await expect.poll(() => state.cloud?.fortRallies?.map(rally => rally.chests)).toEqual([128, 70, 60]);
  expect(state.cloud?.commanders[0]).toMatchObject(commander);

  await page.reload();
  await page.getByRole("tab", { name: "Шагнал", exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await input.fill("99");
  const saves = state.saves;
  const cloud = state.cloud!;
  const recordedAt = Date.now() + 1000;
  state.cloud = { ...cloud, updatedAt: new Date(recordedAt).toISOString(),
    fortRallies: [{ id: "remote", recordedAt, chests: 42 }, ...cloud.fortRallies!] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(totals).toHaveText(["4", "300", "75"]);
  await expect(input).toHaveValue("99");
  expect(state.saves).toBe(saves);

  await history.getByRole("listitem").filter({ hasText: "128 хайрцгууд" }).getByRole("button", { name: /Раллиг хасах/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Раллиг хасах", exact: true }).click();
  await expect(totals).toHaveText(["3", "172", "57.3"]);
  await expect.poll(() => state.cloud?.fortRallies?.map(rally => rally.chests)).toEqual([42, 70, 60]);

  await page.setViewportSize({ width: 320, height: 780 });
  await expect(input).toBeVisible();
  const [speedupsTab, rewardsTab] = await Promise.all([
    page.getByRole("tab", { name: "Хурдасгуур", exact: true }).boundingBox(),
    page.getByRole("tab", { name: "Шагнал", exact: true }).boundingBox(),
  ]);
  expect(rewardsTab!.y).toBe(speedupsTab!.y);
  expect(rewardsTab!.x).toBeGreaterThanOrEqual(speedupsTab!.x + speedupsTab!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(errors).toEqual([]);
});

test("speedup screenshots are read locally through upload and Ctrl+V, reviewed and saved", async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await mockPlanner(page, context, { version: 1, updatedAt: "2026-11-11T09:00:00Z",
    commanders: [{ id: "sun", name: "Sun Tzu", note: "Keep this", startedAt: null, maxedAt: null }] });
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  const screenshot = fileURLToPath(new URL("./fixtures/rok-speedups.png", import.meta.url));
  await page.getByLabel("Хурдасгах дэлгэцийн зураг", { exact: true }).setInputFiles(screenshot);
  await expect(page.getByLabel("Барилга минут", { exact: true })).toHaveValue("33107", { timeout: 60_000 });
  for (const [label, value] of [["Судалгаа", "40815"], ["Цэрэг сургах", "623188"], ["Эмчилгээ", "55900"], ["Бүх нийтийн", "560173"]]) {
    await expect(page.getByLabel(`${label} минут`, { exact: true })).toHaveValue(value);
  }
  expect(state.saves).toBe(0);
  await page.getByLabel("Барилга минут", { exact: true }).fill("33,108");
  await page.getByRole("switch", { name: "Зардлын шинж тэмдэг", exact: true }).check();
  await page.getByRole("button", { name: "Зургийг хадгалах", exact: true }).click();
  await expect.poll(() => state.cloud?.speedups?.length).toBe(1);
  expect(state.cloud?.speedups?.[0].minutes).toEqual({ building: 33108, research: 40815, training: 623188, healing: 55900, universal: 560173 });
  expect(state.cloud?.speedups?.[0].spending).toBe(true);
  expect(state.cloud?.commanders[0].note).toBe("Keep this");
  expect(JSON.stringify(state.cloud)).not.toMatch(/data:image|\.png|base64/);
  const croppedScreenshot = new URL("./fixtures/rok-speedups-with-unit-selector.png", import.meta.url);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, readFileSync(croppedScreenshot).toString("base64"));
  await page.keyboard.press("Control+V");
  await expect(page.getByText("Таван хэмжээгээ бүгдийг нь уншина уу. Санахын өмнө тэдгээрийг хянана уу.")).toBeVisible({ timeout: 60_000 });
  for (const [label, value] of [["Барилга", "11553"], ["Судалгаа", "45401"], ["Цэрэг сургах", "644616"], ["Эмчилгээ", "71480"], ["Бүх нийтийн", "611822"]]) {
    await expect(page.getByLabel(`${label} минут`, { exact: true })).toHaveValue(value);
  }
  await expect(page.getByRole("switch", { name: "Зардлын шинж тэмдэг", exact: true })).not.toBeChecked();
  await page.getByRole("tab", { name: "Жанжид", exact: true }).click();
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  await expect(page.getByLabel("Барилга минут", { exact: true })).toHaveValue("11553");
  await page.getByRole("button", { name: "Таслах", exact: true }).click();
  const beforeReload = state.saves;
  await page.reload();
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  await expect(page.getByRole("list", { name: "Хурдацсан зургийн түүх" }).getByRole("listitem")).toHaveCount(1);
  expect(state.saves).toBe(beforeReload);
  expect(errors).toEqual([]);
});

test("spending checkpoints keep earned gains, sync flags and resume counting from the new inventory", async ({ page, context }) => {
  const amounts = (trainingDays: number) => ({ building: 0, research: 0, training: trainingDays * 1440, healing: 0, universal: 0 });
  const state = await mockPlanner(page, context, { version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [], speedups: [
    { id: "earned", capturedAt: Date.parse("2026-11-11T09:00:00Z"), minutes: amounts(410) },
    { id: "start", capturedAt: Date.parse("2026-11-10T09:00:00Z"), minutes: amounts(400) },
  ] });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  await page.getByRole("button", { name: "Хэдэн минутыг гарын авлагаар оруулна", exact: true }).click();
  for (const type of ["Барилга", "Судалгаа", "Эмчилгээ", "Бүх нийтийн"]) await page.getByLabel(`${type} minutes`, { exact: true }).fill("0");
  await page.getByLabel("Цэрэг сургах минут", { exact: true }).fill(String(200 * 1440));
  await page.getByRole("switch", { name: "Flag as spending", exact: true }).check();
  await page.getByRole("button", { name: "Зургийг хадгалах", exact: true }).click();
  const summary = page.getByRole("region", { name: "Цэрэг сургах", exact: true });
  const table = page.getByRole("table", { name: "Өдөр тутмын хурдасгах статистик", exact: true });
  await expect(summary.locator("dd")).toHaveText(["+10d", "5d / day", "400d"]);
  await expect(table.getByRole("row").filter({ hasText: "2026-11-12" }).getByRole("cell")).toHaveText(["2026-11-12", "200d288,000 min", "0m", "+10d", "5d / day"]);
  await expect.poll(() => state.cloud?.speedups?.[0].spending).toBe(true);
  await page.reload();
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  const newest = page.getByRole("list", { name: "Хурдацсан зургийн түүх" }).getByRole("listitem").first();
  await expect(newest).toContainText("Зардлын хяналтын цэг");
  await newest.locator("summary").click();
  await newest.getByRole("switch").uncheck();
  await expect(summary.locator("dd")).toHaveText(["−200d", "−100d / day", "400d"]);
  await expect.poll(() => state.cloud?.speedups?.[0].spending).toBeUndefined();
  const savesBeforeRefresh = state.saves;
  await page.getByRole("button", { name: "Хэдэн минутыг гарын авлагаар оруулна", exact: true }).click();
  await page.getByLabel("Цэрэг сургах минут", { exact: true }).fill("123");
  await page.getByRole("switch", { name: "Flag as spending", exact: true }).check();
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-13T09:00:00Z", speedups: [
    { id: "next", capturedAt: Date.parse("2026-11-13T09:00:00Z"), minutes: amounts(210) },
    ...state.cloud!.speedups!.map(snapshot => snapshot.id === "earned" || snapshot.id === "start" ? snapshot : { ...snapshot, spending: true }),
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(summary.locator("dd")).toHaveText(["+20d", "6.67d / day", "400d"]);
  await expect(table.getByRole("row").filter({ hasText: "2026-11-13" }).getByRole("cell")).toHaveText(["2026-11-13", "210d302,400 min", "+10d", "+20d", "6.67d / day"]);
  await expect(page.getByLabel("Цэрэг сургах минут", { exact: true })).toHaveValue("123");
  await expect(page.getByRole("switch", { name: "Flag as spending", exact: true })).toBeChecked();
  await page.waitForTimeout(5_200);
  expect(state.saves).toBe(savesBeforeRefresh);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "Таслах", exact: true }).click();
  await page.screenshot({ path: "/tmp/agent-browser/speedup-spending-checkpoint.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("speedup summaries stay separate and daily history sorts, filters and paginates", async ({ page, context }) => {
  const snapshots = Array.from({ length: 12 }, (_, index) => ({ id: `snapshot-${index}`, capturedAt: Date.parse(`2026-11-${String(index + 1).padStart(2, "0")}T09:00:00Z`),
    minutes: { building: (50 + 2 * index) * 1440, research: (20 + index) * 1440, training: (400 + 10 * index) * 1440, healing: (30 - index) * 1440, universal: (200 + 3 * index) * 1440 } })).reverse();
  const state = await mockPlanner(page, context, { version: 1, updatedAt: "2026-11-12T09:00:00Z", commanders: [], speedups: snapshots });
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хурдасгуур", exact: true }).click();
  for (const [type, gain, average, starting] of [["Training", "+110d", "10d / day", "400d"], ["Healing", "−11d", "−1d / day", "30d"], ["Universal", "+33d", "3d / day", "200d"]]) {
    const summary = page.getByRole("region", { name: type, exact: true });
    await expect(summary).toBeVisible();
    await expect(summary.locator("dd")).toHaveText([gain, average, starting]);
  }
  await expect(page.getByRole("combobox", { name: "Хурдасгах төрөл", exact: true })).toHaveText("Цэрэг сургах");
  const table = page.getByRole("table", { name: "Өдөр тутмын хурдасгах статистик", exact: true });
  const latest = table.getByRole("row").filter({ hasText: "2026-11-12" });
  await expect(latest.getByRole("cell")).toHaveText(["2026-11-12", "510d734,400 min", "+10d", "+110d", "10d / day"]);
  await expect(table.getByRole("row")).toHaveCount(11);
  await page.getByRole("button", { name: "Дараах", exact: true }).click();
  await expect(table.getByRole("row")).toHaveCount(3);
  const baseline = table.getByRole("row").filter({ hasText: "2026-11-01" });
  await expect(baseline.getByRole("cell")).toHaveText(["2026-11-01Starting day", "400d576,000 min", "—", "0m", "—"]);
  await page.getByRole("button", { name: "Өмнөх", exact: true }).click();
  await table.getByRole("button", { name: "Огноо", exact: true }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("2026-11-01");
  await page.getByRole("combobox", { name: "Хурдасгах төрөл", exact: true }).click();
  await expect(page.getByRole("option")).toHaveText(["Цэрэг сургах", "Эмчилгээ", "Бүх нийтийн", "Барилга", "Судалгаа"]);
  await page.getByRole("option", { name: "Эмчилгээ", exact: true }).click();
  await expect(table.getByRole("row").filter({ hasText: "2026-11-12" }).getByRole("cell")).toHaveText(["2026-11-12", "19d27,360 min", "−1d", "−11d", "−1d / day"]);
  await page.getByRole("combobox", { name: "Хурдасгах төрөл", exact: true }).click();
  await page.getByRole("option", { name: "Бүх нийтийн", exact: true }).click();
  await expect(table.getByRole("row").filter({ hasText: "2026-11-12" }).getByRole("cell")).toHaveText(["2026-11-12", "233d335,520 min", "+3d", "+33d", "3d / day"]);
  await page.getByRole("combobox", { name: "Хурдасгах төрөл", exact: true }).click();
  await page.getByRole("option", { name: "Барилга", exact: true }).click();
  await expect(table.getByRole("row").filter({ hasText: "2026-11-12" }).getByRole("cell")).toHaveText(["2026-11-12", "72d103,680 min", "+2d", "+22d", "2d / day"]);
  await page.getByRole("button", { name: "Хэдэн минутыг гарын авлагаар оруулна", exact: true }).click();
  await page.getByLabel("Барилга минут", { exact: true }).fill("123");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-13T09:00:00Z", speedups: [{ id: "remote", capturedAt: Date.parse("2026-11-13T09:00:00Z"), minutes: { ...snapshots[0].minutes, building: snapshots[0].minutes.building + 1440 } }, ...snapshots] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(table.getByRole("row").filter({ hasText: "2026-11-13" })).toContainText("+1d");
  await expect(page.getByLabel("Барилга минут", { exact: true })).toHaveValue("123");
  expect(state.saves).toBe(0);
  await page.getByRole("button", { name: "Зургийг хадгалах", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Орох training минутын бүтэн тоо болгон хурдасгах.");
  expect(state.saves).toBe(0);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "Таслах", exact: true }).click();
  await page.screenshot({ path: "/tmp/agent-browser/speedups-desktop.png", fullPage: true });
});

test("commander notes and pairing reminders sync once after five seconds without typing", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Original note.", startedAt: Date.parse("2026-11-11T09:00:00Z"), maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "", startedAt: null, maxedAt: null },
    ], queueNotes: [
      { id: "pending", text: "Original pairing.", beforeCommanderId: "joan", movedAt: null },
      { id: "saved", text: "Original reminder.", beforeCommanderId: "sun", movedAt: Date.parse("2026-11-11T09:00:00Z") },
    ],
  });
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-12T09:00:01Z"));
  await page.goto("/gaming");
  const commanderNote = page.getByLabel("Үүнд тэмдэглэл Sun Tzu", { exact: true });
  await expect(commanderNote).toHaveValue("Original note.");
  await page.clock.runFor(1_000);
  await commanderNote.fill("Save sculptures for the next skill.");
  await page.clock.runFor(3_000);
  expect(state.saves).toBe(0);
  await page.getByRole("textbox", { name: "Хослуулалтын сануулга before Joan of Arc", exact: true }).fill("Pair Joan with Sun.");
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await page.clock.runFor(3_000);
  expect(state.saves).toBe(0);
  await page.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true }).fill("Keep this pair for KvK.");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).queueNotes[1].text)).toBe("Keep this pair for KvK.");
  await page.clock.runFor(4_999);
  expect(state.saves).toBe(0);
  await page.clock.runFor(1);
  await expect.poll(() => state.saves).toBe(1);
  expect(state.cloud?.commanders[0].note).toBe("Save sculptures for the next skill.");
  expect(state.cloud?.queueNotes?.map(note => note.text)).toEqual(["Pair Joan with Sun.", "Keep this pair for KvK."]);
  await page.clock.runFor(60_000);
  expect(state.saves).toBe(1);
  await commanderNote.fill("");
  await page.clock.runFor(5_000);
  await expect.poll(() => state.saves).toBe(2);
  expect(state.cloud?.commanders[0].note).toBe("");
});

test("legendary commander skills track gold heads through expertise and sync across devices", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "alexander", name: "Alexander the Great", note: "Keep this plan.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
    ],
  });
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/gaming");

  const skills = page.getByRole("region", { name: "Ур чадвар · Alexander the Great" });
  const totals = skills.locator('dl[aria-label="Алтан баримлын тооцоо"] dd');
  const skill = (slot: number) => skills.getByRole("combobox", { name: `Чадвар ${slot}`, exact: true });
  async function selectLevel(slot: number, option: string) {
    await skill(slot).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }

  await expect(totals).toHaveText(["0", "690"]);
  await selectLevel(1, "5");
  await expect(totals).toHaveText(["50", "640"]);
  await selectLevel(2, "3");
  await selectLevel(4, "0 · Түгжээтэй");
  await expect(totals).toHaveText(["110", "580"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.clock.runFor(5_000);
  await expect.poll(() => state.cloud?.commanders[0].skillLevels).toEqual([5, 3, 1, 0]);

  await page.evaluate(() => localStorage.removeItem("life:gaming-v1"));
  await page.reload();
  await expect(totals).toHaveText(["110", "580"]);
  await expect(skill(4)).toContainText("Түгжээтэй");
  const saves = state.saves;
  const planner = state.cloud!;
  state.cloud = { ...planner, updatedAt: new Date().toISOString(), commanders: [
    { ...planner.commanders[0], skillLevels: [5, 3, 1, 3] },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(totals).toHaveText(["190", "500"]);
  await expect(skill(4)).toHaveText("3");
  await page.clock.runFor(5_000);
  expect(state.saves).toBe(saves);

  await selectLevel(2, "5");
  await selectLevel(3, "5");
  await selectLevel(4, "5");
  await expect(skills.getByText("Expertise", { exact: true })).toBeVisible();
  await expect(totals).toHaveText(["690", "0"]);
  await page.clock.runFor(5_000);
  await expect.poll(() => state.cloud?.commanders[0].skillLevels).toEqual([5, 5, 5, 5]);
  expect(state.cloud?.commanders[0]).toMatchObject({ note: "Keep this plan.", maxedAt: null });

  await page.getByRole("button", { name: "Дууссан", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Дууссан", exact: true }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Alexander the Great" }) });
  await completed.locator("summary").click();
  await expect(totals).toHaveText(["690", "0"]);
});

test("plan, reorder, time and annotate commander investments on one page", async ({ page, context }) => {
  const state = await mockPlanner(page, context);
  await page.clock.setFixedTime(new Date("2026-11-10T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Хөгжүүлж эхлэх" }).click();
  await page.getByRole("dialog").getByLabel("Жанжны нэр").fill("Sun Tzu");
  await page.getByRole("dialog").getByRole("button", { name: "Эхлэл", exact: true }).click();
  await page.getByLabel("Үүнд тэмдэглэл Sun Tzu").fill("Save sculptures for the last skill.");
  for (const name of ["Joan of Arc", "Custom commander"]) {
    await page.getByLabel("Жанжныг дараалалд нэмэх").fill(name);
    await page.getByRole("button", { name: "Нэмэх", exact: true }).click();
  }
  const custom = page.getByRole("listitem").filter({ hasText: "Custom commander" });
  await custom.locator("summary").click();
  await custom.getByLabel("Үүнд тэмдэглэл Custom commander").fill("Pair with Joan.");
  await custom.getByRole("button", { name: "Хөдөлгөөн Custom commander дээш" }).click();
  await expect(page.getByRole("listitem").first()).toContainText("Custom commander");
  await expect.poll(() => state.cloud?.commanders.find(c => c.name === "Custom commander")?.note).toBe("Pair with Joan.");
  const beforeReload = state.saves;
  await page.reload();
  await expect(page.getByLabel("Үүнд тэмдэглэл Sun Tzu")).toHaveValue("Save sculptures for the last skill.");
  expect(state.saves).toBe(beforeReload);
  await page.clock.setFixedTime(new Date("2026-11-13T11:00:00Z"));
  await page.getByRole("button", { name: "Дууссан" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Дууссан" }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await expect(completed.locator("summary")).toContainText("3d 2h");
  await completed.locator("summary").click();
  await page.getByLabel("Үүнд тэмдэглэл Sun Tzu").fill("Maxed before KvK.");
  await expect(custom).toContainText("Est. макс");
  await page.getByRole("button", { name: "Хөгжүүлж эхлэх" }).click();
  await expect(page.getByLabel("Үүнд тэмдэглэл Custom commander")).toHaveValue("Pair with Joan.");
  await expect.poll(() => state.cloud?.commanders.find(c => c.name === "Sun Tzu")?.note).toBe("Maxed before KvK.");
  await expect(page).toHaveURL(/\/gaming$/);
  const beforeRefresh = state.saves;
  state.cloud = { ...state.cloud!, commanders: state.cloud!.commanders.map(c => c.name === "Custom commander" ? { ...c, note: "Updated on another device." } : c) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByLabel("Үүнд тэмдэглэл Custom commander")).toHaveValue("Updated on another device.");
  expect(state.saves).toBe(beforeRefresh);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "/tmp/agent-browser/gaming-desktop.png", fullPage: true });
});

test("remove an accidental active commander without starting or changing queued investments", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Added by mistake.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
      { id: "queued", name: "Joan of Arc", note: "Keep this plan.", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Устгах Sun Tzu", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Цуцлах", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sun Tzu", exact: true })).toBeVisible();
  expect(state.saves).toBe(0);
  await page.getByRole("button", { name: "Устгах Sun Tzu", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Устгах", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sun Tzu", exact: true })).toHaveCount(0);
  await expect.poll(() => state.cloud?.commanders.map(c => c.id)).toEqual(["queued"]);
  expect(state.cloud?.commanders[0]).toMatchObject({ name: "Joan of Arc", note: "Keep this plan.", startedAt: null });
  const afterRemove = state.saves;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Joan of Arc", exact: true })).toBeVisible();
  expect(state.saves).toBe(afterRemove);
  await page.getByRole("button", { name: "Хөгжүүлж эхлэх", exact: true }).click();
  await expect(page.getByLabel("Үүнд тэмдэглэл Joan of Arc")).toHaveValue("Keep this plan.");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-12T09:00:00Z"));
});

test("correct active and completed start dates while preserving valid investment durations", async ({ page, context }) => {
  const originalStart = Date.parse("2026-11-10T08:59:12.345Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Keep my note.", startedAt: originalStart, maxedAt: null },
      { id: "queued", name: "Joan of Arc", note: "", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  const active = page.locator("article").filter({ has: page.getByRole("heading", { name: "Sun Tzu", exact: true }) });
  await expect(active).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/gaming-active-mobile.png", fullPage: true });
  await active.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Огноо өөрчлөх · Sun Tzu" });
  await expect(editor.getByLabel("Эхлэх огноо", { exact: true })).toHaveValue("2026-11-10T16:59");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/agent-browser/gaming-start-date-mobile.png", fullPage: true });
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  expect(state.saves).toBe(0);
  await active.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor.getByRole("alert")).toHaveText("Enter a valid start date.");
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-09T17:00");
  await editor.getByRole("button", { name: "Цуцлах", exact: true }).click();
  await expect(active).toContainText("2d");
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  expect(state.saves).toBe(0);
  await active.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-13T17:00");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("alert")).toHaveText("Start date cannot be in the future.");
  expect(state.cloud?.commanders[0].startedAt).toBe(originalStart);
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-09T17:00");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(active).toContainText("3d");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-09T09:00:00Z"));
  expect(state.cloud?.commanders[0].note).toBe("Keep my note.");
  const afterEdit = state.saves;
  await page.reload();
  await expect(active).toContainText("3d");
  expect(state.saves).toBe(afterEdit);
  await active.getByRole("button", { name: "Дууссан", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Дууссан", exact: true }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await completed.locator("summary").click();
  await expect(completed.locator("summary")).toContainText("3d");
  const queued = page.getByRole("listitem").filter({ hasText: "Joan of Arc" });
  await expect(queued).toContainText("Est. макс Nov 15, 2026");
  await completed.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-11T17:00");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(completed.locator("summary")).toContainText("1d");
  await expect(queued).toContainText("Est. макс Nov 13, 2026");
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-11T09:00:00Z"));
  await page.clock.setFixedTime(new Date("2026-11-14T09:00:00Z"));
  await completed.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-13T17:00");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("alert")).toHaveText("Start date cannot be after the maxed date.");
  expect(state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-11T09:00:00Z"));
  await editor.getByRole("button", { name: "Цуцлах", exact: true }).click();
});

test("date editor preserves remote corrections and keeps an edited draft during refresh", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "active", name: "Sun Tzu", note: "Original note.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Огноо өөрчлөх · Sun Tzu" });
  const correctedStart = Date.parse("2026-11-09T09:00:12.345Z");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:00:00Z", commanders: [
    { ...state.cloud!.commanders[0], startedAt: correctedStart, note: "Corrected on another device." },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("article textarea")).toHaveValue("Corrected on another device.");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders[0].startedAt)).toBe(correctedStart);
  expect(state.saves).toBe(0);

  await page.getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  await expect(editor.getByLabel("Эхлэх огноо", { exact: true })).toHaveValue("2026-11-09T17:00");
  await editor.getByLabel("Эхлэх огноо", { exact: true }).fill("2026-11-08T17:00");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:30:00Z", commanders: [
    { ...state.cloud!.commanders[0], startedAt: Date.parse("2026-11-11T09:00:00Z"), note: "Latest remote note." },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("article textarea")).toHaveValue("Latest remote note.");
  await expect(editor.getByLabel("Эхлэх огноо", { exact: true })).toHaveValue("2026-11-08T17:00");
  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect.poll(() => state.cloud?.commanders[0].startedAt).toBe(Date.parse("2026-11-08T09:00:00Z"));
  expect(state.cloud?.commanders[0].note).toBe("Latest remote note.");
});

test("pause, switch and resume preserve invested time while excluding paused days", async ({ page, context }) => {
  const startedAt = Date.parse("2026-11-10T09:00:00Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Return after Joan.", startedAt, maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "Keep this pairing.", startedAt: null, maxedAt: null },
      { id: "richard", name: "Richard I", note: "Next investment.", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  const active = page.locator("article");
  await expect(active).toContainText("Sun Tzu");
  await expect(active).toContainText("2d");
  await active.getByRole("button", { name: "Түр завсарлах", exact: true }).click();
  const paused = page.getByRole("list", { name: "Саарсан хөрөнгө оруулалт", exact: true });
  const pausedSun = paused.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await expect(pausedSun.locator("summary")).toContainText("2d");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "sun")?.pauses).toEqual([
    { pausedAt: Date.parse("2026-11-12T09:00:00Z"), resumedAt: null },
  ]);
  const afterPause = state.saves;
  await page.clock.setFixedTime(new Date("2026-11-13T09:00:00Z"));
  await page.reload();
  await expect(pausedSun.locator("summary")).toContainText("2d");
  await expect(page.getByRole("button", { name: "Түр завсарлах", exact: true })).toHaveCount(0);
  expect(state.saves).toBe(afterPause);

  const queuedJoan = page.getByRole("listitem").filter({ hasText: "Joan of Arc" });
  await queuedJoan.locator("summary").click();
  await queuedJoan.getByRole("button", { name: "Эхлэл", exact: true }).click();
  await expect(active).toContainText("Joan of Arc");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "joan")?.startedAt).toBe(Date.parse("2026-11-13T09:00:00Z"));
  await page.clock.setFixedTime(new Date("2026-11-14T09:00:00Z"));
  await page.reload();
  await expect(active).toContainText("1d");
  await pausedSun.locator("summary").click();
  await expect(pausedSun.getByLabel("Үүнд тэмдэглэл Sun Tzu")).toHaveValue("Return after Joan.");
  await pausedSun.getByRole("button", { name: "Өөрчлөгдөх Sun Tzu", exact: true }).click();
  await expect(active).toContainText("Sun Tzu");
  await expect(active).toContainText("2d");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "sun")?.pauses?.[0].resumedAt).toBe(Date.parse("2026-11-14T09:00:00Z"));
  expect(state.cloud?.commanders.find(c => c.id === "sun")?.startedAt).toBe(startedAt);
  expect(state.cloud?.commanders.find(c => c.id === "joan")?.pauses).toEqual([
    { pausedAt: Date.parse("2026-11-14T09:00:00Z"), resumedAt: null },
  ]);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 390) await page.screenshot({ path: "/tmp/agent-browser/gaming-paused-mobile.png", fullPage: true });
  }
  const afterSwitch = state.saves;
  await page.clock.setFixedTime(new Date("2026-11-15T09:00:00Z"));
  await page.reload();
  await expect(active).toContainText("Sun Tzu");
  await expect(active).toContainText("3d");
  expect(state.saves).toBe(afterSwitch);
  await active.getByRole("button", { name: "Дууссан", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Дууссан", exact: true }).click();
  const maxed = page.getByRole("heading", { name: "Бүрэн хөгжүүлсэн жанжид", exact: true }).locator("..").locator("..");
  await expect(maxed).toContainText("Макс хүртэлх дундаж цаг · 3d");
  await expect(maxed.locator("summary").filter({ hasText: "Sun Tzu" })).toContainText("3d");
  const queuedRichard = page.getByRole("listitem").filter({ hasText: "Richard I" });
  await expect(queuedRichard).toContainText("Est. макс Nov 18, 2026");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "sun")?.maxedAt).toBe(Date.parse("2026-11-15T09:00:00Z"));

  await page.clock.setFixedTime(new Date("2026-11-17T09:00:00Z"));
  await page.reload();
  const pausedJoan = paused.locator("details").filter({ has: page.locator("summary", { hasText: "Joan of Arc" }) });
  await expect(pausedJoan.locator("summary")).toContainText("1d");
  await pausedJoan.locator("summary").click();
  await expect(pausedJoan.getByLabel("Үүнд тэмдэглэл Joan of Arc")).toHaveValue("Keep this pairing.");
  await pausedJoan.getByRole("button", { name: "Дахин эхлүүлэх", exact: true }).click();
  await expect(active).toContainText("Joan of Arc");
  await expect(active).toContainText("1d");
  await expect(active.getByLabel("Үүнд тэмдэглэл Joan of Arc")).toHaveValue("Keep this pairing.");
  await expect(queuedRichard).toContainText("Est. макс Nov 22, 2026");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "joan")?.pauses?.[0].resumedAt).toBe(Date.parse("2026-11-17T09:00:00Z"));
  const beforeRemotePause = state.saves;
  await page.clock.setFixedTime(new Date("2026-11-18T09:00:00Z"));
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-18T08:00:00Z", commanders: state.cloud!.commanders.map(c => c.id === "joan"
    ? { ...c, pauses: [...(c.pauses ?? []), { pausedAt: Date.parse("2026-11-17T10:00:00Z"), resumedAt: null }] } : c) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(pausedJoan.locator("summary")).toContainText("1d 1h");
  await expect(active).toHaveCount(0);
  expect(state.saves).toBe(beforeRemotePause);
});

test.describe("commander queue on touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 900 } });

  test("renaming a queued commander preserves their queue position, note and reminder", async ({ page, context }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const updatedAt = "2026-11-10T09:00:00Z";
    const commanders = [
      { id: "sun", name: "Sun Tzu", note: "Keep this investment plan.", startedAt: Date.parse(updatedAt), maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "Keep this pairing.", startedAt: null, maxedAt: null },
      { id: "richard", name: "Richard I", note: "", startedAt: null, maxedAt: null },
    ];
    const queueNotes = [{ id: "pairing", text: "Pair with Sun Tzu.", beforeCommanderId: "joan", movedAt: null }];
    const state = await mockPlanner(page, context, { version: 1, updatedAt, commanders, queueNotes });
    await page.goto("/gaming");
    const summaries = page.getByRole("list", { name: "Хөрөнгө оруулалтын дараалл", exact: true }).locator("summary");
    await expect(summaries).toContainText(["Joan of Arc", "Richard I"]);
    await summaries.first().tap();
    const rename = page.getByRole("button", { name: "Нэр засах · Joan of Arc", exact: true });
    const editor = page.getByRole("dialog", { name: "Жанжны нэр засах", exact: true });
    const name = editor.getByLabel("Жанжны нэр", { exact: true });
    const save = editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true });
    await rename.tap();
    await expect(name).toHaveValue("Joan of Arc");
    await expect(name).toBeFocused();
    await save.tap();
    await expect(editor).toHaveCount(0);
    await expect(rename).toBeFocused();

    await rename.tap();
    await name.fill("   ");
    await save.tap();
    await expect(editor.getByRole("alert")).toHaveText("Enter a commander name.");
    await name.fill("  sUn tZu  ");
    await save.tap();
    await expect(editor.getByRole("alert")).toHaveText("This commander is already in your planner.");
    await name.fill("Canceled draft");
    await editor.getByRole("button", { name: "Цуцлах", exact: true }).tap();
    await expect(editor).toHaveCount(0);
    await expect(summaries).toContainText(["Joan of Arc", "Richard I"]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).updatedAt)).toBe(updatedAt);

    await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих" }).tap();
    await expect(page.locator("html")).toHaveClass(/\blight\b/);
    await rename.tap();
    await expect(name).toHaveValue("Joan of Arc");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await name.fill("  Æthelflæd  ");
    await name.press("Enter");
    await expect(editor).toHaveCount(0);
    await expect(summaries).toContainText(["Æthelflæd", "Richard I"]);
    await expect(page.getByLabel("Үүнд тэмдэглэл Æthelflæd", { exact: true })).toHaveValue("Keep this pairing.");
    const reminder = page.getByRole("textbox", { name: "Хослуулалтын сануулга before Æthelflæd", exact: true });
    await expect(reminder).toHaveValue("Pair with Sun Tzu.");
    await expect.poll(() => state.cloud?.commanders).toMatchObject([commanders[0], { ...commanders[1], name: "Æthelflæd" }, commanders[2]]);
    expect(state.cloud?.queueNotes).toEqual(queueNotes);
    expect(state.saves).toBe(1);

    await page.reload();
    await expect(summaries).toContainText(["Æthelflæd", "Richard I"]);
    await expect(reminder).toHaveValue("Pair with Sun Tzu.");
    expect(state.saves).toBe(1);
    expect(errors).toEqual([]);
  });
});

test("switching directly to a queued commander pauses the active investment in the same save", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Keep Sun’s plan.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "Keep Joan’s plan.", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  const queued = page.getByRole("listitem").filter({ hasText: "Joan of Arc" });
  await queued.locator("summary").click();
  await queued.getByRole("button", { name: "Өөрчлөгдөх Joan of Arc", exact: true }).click();
  await expect(page.locator("article")).toContainText("Joan of Arc");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "joan")?.startedAt).toBe(Date.parse("2026-11-12T09:00:00Z"));
  expect(state.saves).toBe(1);
  expect(state.cloud?.commanders.find(c => c.id === "sun")).toMatchObject({
    note: "Keep Sun’s plan.", startedAt: Date.parse("2026-11-10T09:00:00Z"),
    pauses: [{ pausedAt: Date.parse("2026-11-12T09:00:00Z"), resumedAt: null }],
  });
  await page.reload();
  await expect(page.locator("article")).toContainText("Joan of Arc");
  await expect(page.getByLabel("Үүнд тэмдэглэл Joan of Arc")).toHaveValue("Keep Joan’s plan.");
  expect(state.saves).toBe(1);
});

test("an open start-date draft survives a remote switch and returns focus to the paused commander", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Original Sun note.", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "Joan’s plan.", startedAt: null, maxedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date("2026-11-12T09:00:00Z"));
  await page.goto("/gaming");
  await page.locator("article").getByRole("button", { name: "Огноо өөрчлөх", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Огноо өөрчлөх · Sun Tzu" });
  const date = editor.getByLabel("Эхлэх огноо", { exact: true });
  await date.fill("2026-11-09T17:00");
  await expect(date).toHaveAttribute("max", "2026-11-12T17:00");

  const switchedAt = Date.parse("2026-11-11T10:00:00Z");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:00:00Z", commanders: state.cloud!.commanders.map(c => c.id === "sun"
    ? { ...c, note: "Updated while paused on another device.", pauses: [{ pausedAt: switchedAt, resumedAt: null }] }
    : { ...c, startedAt: switchedAt }) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(date).toHaveAttribute("max", "2026-11-11T18:00");
  await expect(editor).toBeVisible();
  await expect(date).toHaveValue("2026-11-09T17:00");
  expect(state.saves).toBe(0);

  await editor.getByRole("button", { name: "Өөрчлөлт хадгалах", exact: true }).click();
  await expect(editor).toHaveCount(0);
  const pausedSun = page.getByRole("list", { name: "Саарсан хөрөнгө оруулалт", exact: true }).locator("details")
    .filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await expect(pausedSun.getByRole("button", { name: "Огноо өөрчлөх", exact: true })).toBeFocused();
  await expect(pausedSun.getByLabel("Үүнд тэмдэглэл Sun Tzu")).toHaveValue("Updated while paused on another device.");
  await expect(page.locator("article")).toContainText("Joan of Arc");
  await expect.poll(() => state.cloud?.commanders.find(c => c.id === "sun")?.startedAt).toBe(Date.parse("2026-11-09T09:00:00Z"));
  expect(state.cloud?.commanders.find(c => c.id === "sun")).toMatchObject({
    note: "Updated while paused on another device.", pauses: [{ pausedAt: switchedAt, resumedAt: null }],
  });
  expect(state.cloud?.commanders.find(c => c.id === "joan")?.startedAt).toBe(switchedAt);
  expect(state.saves).toBe(1);
});

test("queue pairing reminders stay outside investment calculations and move below the cards when switching", async ({ page, context }) => {
  const now = Date.parse("2026-11-12T09:00:00Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Keep the investment note.", startedAt: Date.parse("2026-11-11T09:00:00Z"), maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "", startedAt: null, maxedAt: null },
      { id: "richard", name: "Richard I", note: "", startedAt: null, maxedAt: null },
      { id: "cao", name: "Cao Cao", note: "", startedAt: Date.parse("2026-11-07T09:00:00Z"), maxedAt: Date.parse("2026-11-09T09:00:00Z") },
    ],
  });
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/gaming");
  const queue = page.getByRole("list", { name: "Хөрөнгө оруулалтын дараалл", exact: true });
  await expect(queue.locator("summary")).toHaveCount(2);
  const originalQueue = await queue.locator("summary").allTextContents();
  const originalCommanders = await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders);
  await page.getByRole("button", { name: "Тэмдэглэл нэмэх өмнө Richard I", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Хослуулалтын сануулга нэмэх", exact: true });
  await editor.getByLabel("Хослуулалтын сануулга", { exact: true }).fill("   ");
  await editor.getByRole("button", { name: "Тэмдэглэл нэмэх", exact: true }).click();
  await expect(editor).toBeVisible();
  expect(state.saves).toBe(0);
  await editor.getByLabel("Хослуулалтын сануулга", { exact: true }).fill("  Joan + Richard for the next march.  ");
  await editor.getByRole("button", { name: "Тэмдэглэл нэмэх", exact: true }).click();
  await expect(editor).toHaveCount(0);
  const pending = page.getByRole("textbox", { name: "Хослуулалтын сануулга before Richard I", exact: true });
  await expect(pending).toHaveValue("Joan + Richard for the next march.");
  await pending.fill("Joan + Richard: keep them paired.");
  await expect.poll(() => state.cloud?.queueNotes?.[0].text).toBe("Joan + Richard: keep them paired.");
  expect(state.cloud?.queueNotes?.[0].movedAt).toBeNull();
  expect(state.cloud?.commanders).toEqual(originalCommanders);
  expect(await queue.locator("summary").allTextContents()).toEqual(originalQueue);
  await expect(page.locator("article")).toContainText("1d");
  const firstBounds = await queue.locator("summary").first().boundingBox();
  const noteBounds = await pending.boundingBox();
  const secondBounds = await queue.locator("summary").nth(1).boundingBox();
  expect(noteBounds!.y).toBeGreaterThan(firstBounds!.y + firstBounds!.height);
  expect(noteBounds!.y + noteBounds!.height).toBeLessThan(secondBounds!.y);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 390) await page.screenshot({ path: "/tmp/agent-browser/gaming-reminders-mobile.png", fullPage: true });
  }

  const beforeSwitch = state.saves;
  const richard = queue.locator("li").filter({ has: page.locator("summary", { hasText: "Richard I" }) });
  await richard.locator("summary").click();
  await richard.getByRole("button", { name: "Өөрчлөгдөх Richard I", exact: true }).click();
  const saved = page.getByRole("list", { name: "Савсан хослуулалтын сануулга", exact: true });
  await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Joan + Richard: keep them paired.");
  await expect(pending).toHaveCount(0);
  await expect(page.locator("article")).toContainText("Richard I");
  await expect.poll(() => state.cloud?.queueNotes?.[0].movedAt).toBe(now);
  expect(state.saves).toBe(beforeSwitch + 1);
  expect(state.cloud?.commanders.find(c => c.id === "joan")?.startedAt).toBeNull();
  expect(state.cloud?.commanders.find(c => c.id === "sun")?.note).toBe("Keep the investment note.");
  const cardBottoms = await page.getByRole("heading", { name: /^(Active investment|Investment queue)$/ }).evaluateAll(headings =>
    headings.map(heading => heading.parentElement!.getBoundingClientRect().bottom));
  const savedBounds = await saved.boundingBox();
  expect(savedBounds!.y).toBeGreaterThan(Math.max(...cardBottoms));
  await saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true }).fill("Joan + Richard: use this pair in KvK.");
  await expect.poll(() => state.cloud?.queueNotes?.[0].text).toBe("Joan + Richard: use this pair in KvK.");
  const afterEdit = state.saves;
  await page.reload();
  await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Joan + Richard: use this pair in KvK.");
  expect(state.saves).toBe(afterEdit);
  await saved.getByRole("button", { name: "Хослуулалтын сануулга устгах", exact: true }).click();
  await expect.poll(() => state.cloud?.queueNotes).toEqual([]);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveCount(0);
});

test("pairing reminders start with the next commander and refresh from another device without echo saves", async ({ page, context }) => {
  const now = Date.parse("2026-11-12T09:00:00Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "", startedAt: null, maxedAt: null },
      { id: "joan", name: "Joan of Arc", note: "", startedAt: null, maxedAt: null },
    ], queueNotes: [
      { id: "first-pair", text: "Sun + Joan.", beforeCommanderId: "sun", movedAt: null },
      { id: "later-pair", text: "Joan + Richard.", beforeCommanderId: "joan", movedAt: null },
    ],
  });
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/gaming");
  const sunReminder = page.getByRole("textbox", { name: "Хослуулалтын сануулга before Sun Tzu", exact: true });
  await expect(sunReminder).toHaveValue("Sun + Joan.");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:00:00Z", queueNotes: state.cloud!.queueNotes!.map(note =>
    note.id === "first-pair" ? { ...note, text: "Sun + Joan, updated on another device." } : note) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(sunReminder).toHaveValue("Sun + Joan, updated on another device.");
  expect(state.saves).toBe(0);
  await page.getByRole("button", { name: "Хөгжүүлж эхлэх", exact: true }).click();
  const saved = page.getByRole("list", { name: "Савсан хослуулалтын сануулга", exact: true });
  await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Sun + Joan, updated on another device.");
  await expect.poll(() => state.cloud?.queueNotes?.find(note => note.id === "first-pair")?.movedAt).toBe(now);
  expect(state.saves).toBe(1);

  const pendingJoan = page.getByRole("listitem", { name: "Хослуулалтын сануулга before Joan of Arc", exact: true });
  await pendingJoan.getByRole("button", { name: "Хослуулалтын сануулга устгах", exact: true }).click();
  await expect.poll(() => state.cloud?.queueNotes?.map(note => note.id)).toEqual(["first-pair"]);
  expect(state.cloud?.commanders.find(c => c.id === "joan")?.startedAt).toBeNull();
  const beforeRemote = state.saves;
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T09:01:00Z", queueNotes: [
    { ...state.cloud!.queueNotes![0], text: "Saved reminder corrected remotely." },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Saved reminder corrected remotely.");
  expect(state.saves).toBe(beforeRemote);
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T09:02:00Z", queueNotes: [] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveCount(0);
  expect(state.saves).toBe(beforeRemote);
});

for (const remoteChange of ["starts", "is removed"] as const) {
  test(`an open pairing draft survives when its commander ${remoteChange} on another device`, async ({ page, context }) => {
    const now = Date.parse("2026-11-12T09:00:00Z");
    const state = await mockPlanner(page, context, {
      version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [
        { id: "sun", name: "Sun Tzu", note: "Keep Sun’s plan.", startedAt: null, maxedAt: null },
        { id: "joan", name: "Joan of Arc", note: "Keep Joan’s plan.", startedAt: null, maxedAt: null },
      ],
    });
    await page.clock.setFixedTime(new Date(now));
    await page.goto("/gaming");
    await page.getByRole("button", { name: "Тэмдэглэл нэмэх өмнө Joan of Arc", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Хослуулалтын сануулга нэмэх", exact: true });
    await editor.getByLabel("Хослуулалтын сануулга", { exact: true }).fill("Keep Sun + Joan together after this investment.");

    state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:59:00Z", commanders: remoteChange === "starts"
      ? state.cloud!.commanders.map(commander => commander.id === "joan" ? { ...commander, startedAt: now - 60_000 } : commander)
      : state.cloud!.commanders.filter(commander => commander.id !== "joan") };
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await expect(editor).toBeVisible();
    await expect(editor.getByText("Энэ командлагч эгзэгтэй байхаа больсон. Үүний оронд энэ сануулгаг төлөвлөгчийн доор хадгална уу.", { exact: true })).toBeVisible();
    await expect(editor.getByLabel("Хослуулалтын сануулга", { exact: true })).toHaveValue("Keep Sun + Joan together after this investment.");
    expect(state.saves).toBe(0);
    const remoteCommanders = await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders);
    await editor.getByRole("button", { name: "Сануулга хадгалах", exact: true }).click();
    await expect(editor).toHaveCount(0);
    const saved = page.getByRole("list", { name: "Савсан хослуулалтын сануулга", exact: true });
    await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Keep Sun + Joan together after this investment.");
    await expect.poll(() => state.cloud?.queueNotes?.[0].movedAt).toBe(now);
    expect(state.saves).toBe(1);
    expect(state.cloud?.commanders).toEqual(remoteCommanders);
    await page.reload();
    await expect(saved.getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true })).toHaveValue("Keep Sun + Joan together after this investment.");
    expect(state.saves).toBe(1);
  });
}

test("a reminder below the last queued commander stays with that commander until their investment starts", async ({ page, context }) => {
  const now = Date.parse("2026-11-12T09:00:00Z");
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [
      { id: "sun", name: "Sun Tzu", note: "Keep investing.", startedAt: Date.parse("2026-11-11T09:00:00Z"), maxedAt: null },
      { id: "richard", name: "Richard I", note: "Keep this note too.", startedAt: null, maxedAt: null },
      { id: "cao", name: "Cao Cao", note: "", startedAt: Date.parse("2026-11-07T09:00:00Z"), maxedAt: Date.parse("2026-11-09T09:00:00Z") },
    ],
  });
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/gaming");
  const queue = page.getByRole("list", { name: "Хөрөнгө оруулалтын дараалл", exact: true });
  await expect(queue.locator("summary")).toHaveCount(1);
  const originalQueue = await queue.locator("summary").allTextContents();
  const originalCommanders = await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders);
  const addAfter = page.getByRole("button", { name: "Тэмдэглэл нэмэх after Richard I", exact: true });
  await expect(addAfter).toBeVisible();
  const lastBounds = await queue.locator("summary").last().boundingBox();
  const addBounds = await addAfter.boundingBox();
  expect(addBounds!.y).toBeGreaterThanOrEqual(lastBounds!.y + lastBounds!.height);
  await addAfter.click();
  const editor = page.getByRole("dialog", { name: "Хослуулалтын сануулга нэмэх", exact: true });
  await expect(editor.getByText(/Энэ тэмдэглэл гарч ирэв after Richard I\./)).toBeVisible();
  await editor.getByLabel("Хослуулалтын сануулга", { exact: true }).fill("Richard + Sun for the final march.");
  await editor.getByRole("button", { name: "Тэмдэглэл нэмэх", exact: true }).click();
  const reminder = page.getByRole("textbox", { name: "Хослуулалтын сануулга after Richard I", exact: true });
  await expect(reminder).toHaveValue("Richard + Sun for the final march.");
  const noteBounds = await reminder.boundingBox();
  expect(noteBounds!.y).toBeGreaterThan(lastBounds!.y + lastBounds!.height);
  await reminder.fill("Richard + Sun: remember their pairing.");
  await expect.poll(() => state.cloud?.queueNotes?.[0].text).toBe("Richard + Sun: remember their pairing.");
  expect(state.cloud?.commanders).toEqual(originalCommanders);
  expect(await queue.locator("summary").allTextContents()).toEqual(originalQueue);
  await expect(page.locator("article")).toContainText("1d");
  const beforeReload = state.saves;
  await page.reload();
  await expect(reminder).toHaveValue("Richard + Sun: remember their pairing.");
  expect(state.saves).toBe(beforeReload);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "/tmp/agent-browser/gaming-last-queue-note-desktop.png", fullPage: true });

  await page.getByLabel("Жанжныг дараалалд нэмэх").fill("Joan of Arc");
  await page.getByRole("button", { name: "Нэмэх", exact: true }).click();
  await expect(queue.locator("summary")).toHaveCount(2);
  const richardBounds = await queue.locator("summary").first().boundingBox();
  const retainedBounds = await reminder.boundingBox();
  const joanBounds = await queue.locator("summary").last().boundingBox();
  expect(retainedBounds!.y).toBeGreaterThan(richardBounds!.y + richardBounds!.height);
  expect(retainedBounds!.y + retainedBounds!.height).toBeLessThan(joanBounds!.y);
  const richard = queue.locator("li").filter({ has: page.locator("summary", { hasText: "Richard I" }) });
  await richard.locator("summary").click();
  await richard.getByRole("button", { name: "Өөрчлөгдөх Richard I", exact: true }).click();
  await expect(reminder).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Савсан хослуулалтын сануулга", exact: true }).getByRole("textbox", { name: "Савсан хослуулалтын сануулга", exact: true }))
    .toHaveValue("Richard + Sun: remember their pairing.");
  await expect.poll(() => state.cloud?.queueNotes?.[0].movedAt).toBe(now);
  expect(state.cloud?.commanders.find(commander => commander.name === "Joan of Arc")?.startedAt).toBeNull();
});

test("gearing lists every item with two checkpoints and moves completed gear to history", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-10T09:00:00Z",
    commanders: [{ id: "sun", name: "Sun Tzu", note: "Keep commander progress", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null }],
  });
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-12T09:00:01Z"));
  await page.goto("/gaming");
  await expect(page.getByLabel("Үүнд тэмдэглэл Sun Tzu")).toHaveValue("Keep commander progress");
  const originalCommanders = await page.evaluate(() => JSON.parse(localStorage.getItem("life:gaming-v1")!).commanders);
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  const gear = page.getByRole("tabpanel", { name: "Хэрэгсэл", exact: true });
  for (const name of ["Weapon", "Helmet", "Boots"]) {
    await gear.getByLabel("Тоног төхөөрөмжийн нэр", { exact: true }).fill(name);
    await gear.getByRole("button", { name: "Гүүрийг нэмэх", exact: true }).click();
  }
  const progress = gear.getByRole("list", { name: "Үйлдвэрлэл явагдаж байна", exact: true });
  await expect(progress.getByRole("listitem")).toHaveCount(3);
  for (const name of ["Weapon", "Helmet", "Boots"]) {
    await expect(progress.getByLabel(`Үүнд тэмдэглэл ${name}`, { exact: true })).toBeVisible();
    await expect(progress.getByRole("switch", { name: `Blueprint for ${name}`, exact: true })).not.toBeChecked();
    await expect(progress.getByRole("switch", { name: `Forged for ${name}`, exact: true })).not.toBeChecked();
  }
  await expect(gear.getByRole("button", { name: "Хөгжүүлж эхлэх", exact: true })).toHaveCount(0);
  await expect(gear.getByRole("heading", { name: "Хөрөнгө оруулалтын дараалл", exact: true })).toHaveCount(0);
  await progress.getByLabel("Үүнд тэмдэглэл Weapon", { exact: true }).fill("Save legendary materials");
  await progress.getByRole("switch", { name: "Blueprint for Weapon", exact: true }).check();
  await progress.getByRole("switch", { name: "Blueprint for Helmet", exact: true }).check();
  await expect(progress.getByRole("listitem")).toHaveCount(3);
  await expect(progress.getByRole("switch", { name: "Forged for Weapon", exact: true })).not.toBeChecked();
  await page.clock.runFor(5_000);
  await expect.poll(() => state.cloud?.gear?.length).toBe(3);
  expect(state.cloud?.gear?.find(item => item.name === "Weapon")).toMatchObject({ blueprintsDone: true, forgedDone: false, completedAt: null });
  expect(state.cloud?.commanders).toEqual(originalCommanders);

  await progress.getByRole("switch", { name: "Forged for Weapon", exact: true }).click();
  const history = gear.getByRole("list", { name: "Хэрэгслийн түүх", exact: true });
  await expect(history.getByRole("heading", { name: "Weapon", exact: true })).toBeVisible();
  await expect(progress.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("switch", { name: "Forged for Weapon", exact: true })).toBeFocused();
  await expect(history.getByLabel("Үүнд тэмдэглэл Weapon", { exact: true })).toHaveValue("Save legendary materials");
  await page.clock.runFor(5_000);
  await expect.poll(() => state.cloud?.gear?.find(item => item.name === "Weapon")?.completedAt).toBe(Date.parse("2026-11-12T09:00:06Z"));
  const saves = state.saves;
  await page.reload();
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  await expect(history.getByRole("switch", { name: "Blueprint for Weapon", exact: true })).toBeChecked();
  await expect(progress.getByRole("switch", { name: "Blueprint for Helmet", exact: true })).toBeChecked();
  expect(state.saves).toBe(saves);
  await history.getByRole("switch", { name: "Blueprint for Weapon", exact: true }).click();
  await expect(progress.getByRole("listitem")).toHaveCount(3);
  await expect(progress.getByRole("switch", { name: "Blueprint for Weapon", exact: true })).toBeFocused();
  await expect(progress.getByRole("switch", { name: "Forged for Weapon", exact: true })).toBeChecked();
  await progress.getByRole("switch", { name: "Blueprint for Weapon", exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(1);
  await gear.getByLabel("Шинэ тоног төхөөрөмжийн сануулга", { exact: true }).fill("Keep spare blueprints");
  await gear.getByRole("button", { name: "Тэмдэглэл нэмэх", exact: true }).click();
  await expect(gear.getByRole("list", { name: "Тоног төхөөрөмжийн сануулга", exact: true }).getByRole("textbox")).toHaveValue("Keep spare blueprints");
  await gear.getByRole("button", { name: "Хасах Boots", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Гүйцэтгэлийг хасах", exact: true }).click();
  await expect(progress.getByRole("listitem")).toHaveCount(1);
  await page.clock.runFor(5_000);
  await expect.poll(() => state.cloud?.gear?.length).toBe(2);
  expect(state.cloud?.commanders).toEqual(originalCommanders);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.screenshot({ path: "/tmp/agent-browser/gearing-checkpoints-desktop.png", fullPage: true });
  await page.getByRole("tab", { name: "Жанжид", exact: true }).click();
  await expect(page.getByLabel("Үүнд тэмдэглэл Sun Tzu")).toHaveValue("Keep commander progress");
});

test("gearing checkpoints refresh without echo saves and keep notes and form drafts", async ({ page, context }) => {
  const state = await mockPlanner(page, context, {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [],
    gear: [{ id: "boots", name: "Boots", note: "Original gear note", blueprintsDone: false, forgedDone: false, completedAt: null }],
  });
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-12T09:00:01Z"));
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  const gear = page.getByRole("tabpanel", { name: "Хэрэгсэл", exact: true });
  await expect(gear.getByLabel("Үүнд тэмдэглэл Boots", { exact: true })).toHaveValue("Original gear note");
  await gear.getByLabel("Тоног төхөөрөмжийн нэр", { exact: true }).fill("Unsaved gear draft");
  await gear.getByLabel("Шинэ тоног төхөөрөмжийн сануулга", { exact: true }).fill("Unsaved reminder draft");
  await page.getByRole("tab", { name: "Жанжид", exact: true }).click();
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  await expect(gear.getByLabel("Тоног төхөөрөмжийн нэр", { exact: true })).toHaveValue("Unsaved gear draft");
  state.cloud = { ...state.cloud!, updatedAt: "2026-11-12T08:59:00Z", gear: [
    { ...state.cloud!.gear![0], note: "Updated on another device", blueprintsDone: true, forgedDone: true, completedAt: Date.parse("2026-11-12T08:00:00Z") },
  ] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await page.clock.runFor(100);
  const history = gear.getByRole("list", { name: "Хэрэгслийн түүх", exact: true });
  await expect(history.getByLabel("Үүнд тэмдэглэл Boots", { exact: true })).toHaveValue("Updated on another device");
  await expect(history.getByRole("switch", { name: "Blueprint for Boots", exact: true })).toBeChecked();
  await expect(history.getByRole("switch", { name: "Forged for Boots", exact: true })).toBeChecked();
  await expect(gear.getByLabel("Шинэ тоног төхөөрөмжийн сануулга", { exact: true })).toHaveValue("Unsaved reminder draft");
  expect(state.saves).toBe(0);
  await history.getByLabel("Үүнд тэмдэглэл Boots", { exact: true }).fill("Edited on this device");
  await page.clock.runFor(4_999);
  expect(state.saves).toBe(0);
  await page.clock.runFor(1);
  await expect.poll(() => state.saves).toBe(1);
  expect(state.cloud?.gear?.[0].note).toBe("Edited on this device");
  expect(state.cloud?.gear?.[0].completedAt).toBe(Date.parse("2026-11-12T08:00:00Z"));
  await page.clock.runFor(60_000);
  expect(state.saves).toBe(1);
});

test("gearing migrates the previous planner and preserves pending and saved reminders without a save", async ({ page, context }) => {
  // This fixture deliberately uses the document shape from before checkpoints.
  const legacy = {
    version: 1, updatedAt: "2026-11-11T09:00:00Z", commanders: [],
    gear: [
      { id: "queued", name: "Helmet", note: "Blueprint plan", startedAt: null, maxedAt: null },
      { id: "active", name: "Boots", note: "Materials plan", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: null },
      { id: "done", name: "Weapon", note: "Finished", startedAt: Date.parse("2026-11-10T09:00:00Z"), maxedAt: Date.parse("2026-11-11T09:00:00Z") },
    ], gearQueueNotes: [
      { id: "pending", text: "Old queue note", beforeGearId: "queued", movedAt: null },
      { id: "saved", text: "Old saved reminder", beforeGearId: "active", movedAt: Date.parse("2026-11-10T09:00:00Z") },
    ],
  };
  const state = await mockPlanner(page, context, legacy as unknown as GamingData);
  await page.clock.install({ time: new Date("2026-11-12T09:00:00Z") });
  await page.clock.pauseAt(new Date("2026-11-12T09:00:01Z"));
  await page.goto("/gaming");
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  const gear = page.getByRole("tabpanel", { name: "Хэрэгсэл", exact: true });
  const progress = gear.getByRole("list", { name: "Үйлдвэрлэл явагдаж байна", exact: true });
  await expect(progress.getByRole("listitem")).toHaveCount(2);
  await expect(progress.getByLabel("Үүнд тэмдэглэл Helmet", { exact: true })).toHaveValue("Blueprint plan");
  await expect(progress.getByRole("switch", { name: "Blueprint for Boots", exact: true })).not.toBeChecked();
  const history = gear.getByRole("list", { name: "Хэрэгслийн түүх", exact: true });
  await expect(history.getByLabel("Үүнд тэмдэглэл Weapon", { exact: true })).toHaveValue("Finished");
  await expect(history.getByRole("switch", { name: "Blueprint for Weapon", exact: true })).toBeChecked();
  await expect(history.getByRole("switch", { name: "Forged for Weapon", exact: true })).toBeChecked();
  const reminders = gear.getByRole("list", { name: "Тоног төхөөрөмжийн сануулга", exact: true });
  await expect(reminders.getByRole("textbox").first()).toHaveValue("Old queue note");
  await expect(reminders.getByRole("textbox").last()).toHaveValue("Old saved reminder");
  await page.clock.runFor(60_000);
  expect(state.saves).toBe(0);
  await reminders.getByRole("textbox").first().fill("Updated old note");
  await page.clock.runFor(5_000);
  await expect.poll(() => state.saves).toBe(1);
  expect(state.cloud?.gearNotes?.map(note => note.text)).toEqual(["Updated old note", "Old saved reminder"]);
  expect(state.cloud?.gear?.find(item => item.id === "done")?.completedAt).toBe(Date.parse("2026-11-11T09:00:00Z"));
  await page.reload();
  await page.getByRole("tab", { name: "Хэрэгсэл", exact: true }).click();
  await expect(reminders.getByRole("textbox").first()).toHaveValue("Updated old note");
  expect(state.saves).toBe(1);
});

test("gold heads track a fresh and paused commander, review a screenshot and sync absolute totals", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const paused = { id: "paused", name: "Paused target", startedAt: 1, maxedAt: null, note: "Wait",
    pauses: [{ pausedAt: 2, resumedAt: null }], skillLevels: [5, 5, 1, 1] as const };
  const state = await mockPlanner(page, context, { version: 1, updatedAt: "2026-01-01T00:00:00Z", commanders: [paused] });
  await page.goto("/gaming");
  const tab = page.getByRole("tab", { name: "Gold Heads" });
  await page.getByRole("tab", { name: "Жанжид", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const input = page.getByLabel("Одоогийн нийт тоо");
  const progress = page.getByRole("progressbar", { name: "Шинэ жанжин" });
  await input.fill("-5");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("бүхэл тоо");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 90;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "navy";
    draw.fillRect(0, 0, 200, 90);
    draw.fillStyle = "white";
    draw.font = "bold 60px Arial";
    draw.fillText("345", 42, 65);
    return canvas.toDataURL().split(",")[1];
  });
  await page.getByLabel("Алтан баримлын зураг").setInputFiles({ name: "count.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(input).toHaveValue("345", { timeout: 25000 });
  expect(state.saves).toBe(0);
  await input.press("Enter");
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  await expect(page.getByRole("progressbar", { name: paused.name })).toHaveAttribute("aria-valuenow", "69");
  await expect.poll(() => state.cloud?.goldHeads?.map(row => row.total)).toEqual([345]);
  expect(state.cloud!.commanders).toEqual([paused]);
  await page.reload();
  await page.getByRole("button", { name: "Gold Heads · 345 / 690" }).click();
  await expect(input).toBeFocused();
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  await input.fill("0");
  const recordedAt = Date.now() + 100;
  const saves = state.saves;
  state.cloud = { ...state.cloud!, updatedAt: new Date(recordedAt).toISOString(),
    goldHeads: [{ id: "other", recordedAt, total: 700 }, ...state.cloud!.goldHeads!] };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(progress).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText("Бэлэн · 10 үлдэнэ")).toBeVisible();
  await expect(input).toHaveValue("0");
  expect(state.saves).toBe(saves);
  await input.press("Enter");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await page.getByRole("button", { name: "Сүүлийн бүртгэлийг буцаах" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Буцаах", exact: true }).click();
  await expect(progress).toHaveAttribute("aria-valuenow", "100");
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 320, height: 760 });
    await expect(input).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  expect(errors).toEqual([]);
});
