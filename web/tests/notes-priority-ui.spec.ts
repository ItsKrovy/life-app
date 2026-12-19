import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { normalizeNotesData, type NotesData } from "../src/modules/notes/lib/types";

async function notesFixture(context: BrowserContext, initialCloud?: NotesData, enableOnLoad = true) {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true,
  }]);
  if (enableOnLoad) {
    await context.addInitScript(() => localStorage.setItem("life:notes-v1:cloud-sync", "true"));
  }
  let cloud = initialCloud ?? normalizeNotesData({ updatedAt: "2026-10-23T12:00:00.000Z", notes: [
    { id: "shopping", title: "Shopping", body: "Pick up groceries", items: [
      { id: "milk", text: "Milk", checked: false, quantity: 2, unitPrice: 5000 },
    ] },
    { id: "ideas", title: "Ideas", body: "Weekend plans" },
    { id: "work", title: "Work", body: "Prepare for Monday" },
  ] });
  const writes: NotesData[] = [];
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) { await route.continue(); return; }
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as {
      data: { pathname?: string; value?: NotesData }
    } : null;
    let result: unknown;
    if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = {
      ok: true,
      envelope: request?.data.pathname === "notes/data.json" ? { updatedAt: cloud.updatedAt, data: cloud } : null,
    };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "notes/data.json") {
      cloud = structuredClone(request.data.value!);
      writes.push(cloud);
      result = { ok: true, updatedAt: cloud.updatedAt, value: cloud };
    } else { await route.continue(); return; }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });
  return { writes, cloud: () => cloud, setCloud: (value: NotesData) => { cloud = value; } };
}

const titles = (page: Page) => page.getByRole("list", { name: "Ач холбогдлоор эрэмбэлсэн тэмдэглэл" }).getByRole("heading");

async function dragToTop(page: Page, name: string) {
  const handle = page.getByRole("button", { name: `Дахин захиалгалах ${name}`, exact: true });
  await handle.hover();
  const from = (await handle.boundingBox())!;
  const to = (await page.getByRole("button", { name: "Дахин захиалгалах Shopping", exact: true }).boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2 - 10, { steps: 24 });
}

test("notes start as compact entries, open into an editor, and stay closed on returning and reloading", async ({ page, context }) => {
  const fixture = await notesFixture(context, undefined, false);
  await page.goto("/notes");
  const cloudSync = page.getByRole("switch", { name: "Үүлэн синк" });
  await expect(cloudSync).not.toBeChecked();
  await cloudSync.focus();
  await page.keyboard.press("Space");
  await expect(cloudSync).toBeChecked();
  await expect(titles(page)).toHaveText(["Shopping", "Ideas", "Work"]);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  expect(fixture.writes).toHaveLength(0);
  await page.getByRole("link", { name: "Нээх Shopping", exact: true }).click();
  await expect(page).toHaveURL(/\/notes\/shopping$/);
  await expect(page.getByLabel("тэмдэглэлийн текст", { exact: true })).toHaveValue("Pick up groceries");
  await expect(page.getByRole("link", { name: "Нээх Ideas", exact: true })).toHaveCount(0);
  await page.getByLabel("тэмдэглэлийн нэр", { exact: true }).fill("Weekend shopping");
  await page.getByLabel("тэмдэглэлийн текст", { exact: true }).fill("Bring reusable bags");
  await page.getByRole("checkbox", { name: "Марк Milk бүрэн бүтэн", exact: true }).check();
  await page.getByRole("button", { name: "Үзэх жагсаалтын элементийг нэмэх", exact: true }).click();
  await page.getByLabel("Бүтээмж", { exact: true }).fill("Coffee");
  await page.getByLabel("Худалдан авах холбоос (зөвчтэй)").fill("https://shop.example/coffee");
  await page.getByRole("button", { name: "Бүтээгдэхүүн нэмэх", exact: true }).click();
  await page.getByRole("link", { name: "тэмдэглэл рүү буцах", exact: true }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Нээх Weekend shopping", exact: true })).toContainText("Bring reusable bags");
  await expect.poll(() => fixture.cloud().notes[0].items.length).toBe(2);
  expect(fixture.cloud().notes[0].items[0].checked).toBe(true);
  await page.reload();
  await expect(titles(page)).toHaveText(["Weekend shopping", "Ideas", "Work"]);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("link", { name: "Нээх Weekend shopping", exact: true }).click();
  await expect(page.getByLabel("тэмдэглэлийн текст", { exact: true })).toHaveValue("Bring reusable bags");
  await page.goBack();
  await expect(titles(page)).toHaveCount(3);
});

test("drag priority saves once on drop and survives reload; keyboard order and new notes also work", async ({ page, context }) => {
  const fixture = await notesFixture(context);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/notes");
  await expect(titles(page)).toHaveCount(3);
  await dragToTop(page, "Work");
  await expect(titles(page)).toHaveText(["Work", "Shopping", "Ideas"]);
  expect(fixture.writes).toHaveLength(0);
  await page.mouse.up();
  await expect.poll(() => fixture.writes.length).toBe(1);
  expect(fixture.cloud().notes.map(note => note.id)).toEqual(["work", "shopping", "ideas"]);
  await page.reload();
  await expect(titles(page)).toHaveText(["Work", "Shopping", "Ideas"]);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  const handle = page.getByRole("button", { name: "Дахин захиалгалах Ideas", exact: true });
  await handle.focus();
  await page.keyboard.press("Home");
  await expect(titles(page)).toHaveText(["Ideas", "Work", "Shopping"]);
  await expect(handle).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(titles(page)).toHaveText(["Work", "Ideas", "Shopping"]);
  await expect.poll(() => fixture.cloud().notes[1].id).toBe("ideas");
  await page.getByRole("button", { name: "Шинэ тэмдэглэл", exact: true }).click();
  await expect(page.getByLabel("тэмдэглэлийн нэр", { exact: true })).toBeFocused();
  await page.getByLabel("тэмдэглэлийн нэр", { exact: true }).fill("First priority");
  await page.getByRole("link", { name: "тэмдэглэл рүү буцах", exact: true }).click();
  await expect(titles(page)).toHaveText(["First priority", "Work", "Ideas", "Shopping"]);
  await page.getByRole("link", { name: "Нээх First priority", exact: true }).click();
  await page.getByRole("button", { name: "Устгах First priority", exact: true }).click();
  await page.getByRole("button", { name: "Санах тэмдэглэл", exact: true }).click();
  await expect(page.getByLabel("тэмдэглэлийн нэр", { exact: true })).toHaveValue("First priority");
  await page.getByRole("button", { name: "Устгах First priority", exact: true }).click();
  await page.getByRole("button", { name: "Тэмдэглэл устгах", exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(titles(page)).toHaveText(["Work", "Ideas", "Shopping"]);
  expect(errors).toEqual([]);
});

test("buylist priorities sort alphabetically above unfinished rows and checked rows stay last across saves and refreshes", async ({ page, context }) => {
  const fixture = await notesFixture(context, normalizeNotesData({
    updatedAt: "2026-10-23T12:00:00.000Z",
    notes: [{ id: "buylist", title: "Buylist", items: [
      { id: "avocado", text: "Avocado", checked: true, priority: true },
      { id: "zucchini", text: "Zucchini" },
      { id: "bread", text: "bread", priority: true },
      { id: "apples", text: "Apples" },
      { id: "coffee", text: "Coffee", priority: true, quantity: 2, unitPrice: 5000, purchaseUrl: "https://shop.example/coffee" },
      { id: "soap", text: "Soap", checked: true },
    ] }],
  }));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/notes/buylist");
  const items = page.getByRole("list", { name: "Үзэх жагсаалтын зүйлүүд" }).getByRole("listitem");
  const names = items.locator("p:first-child");
  await expect(names).toHaveText(["bread", "Coffee", "Zucchini", "Apples", "Avocado", "Soap"]);
  expect(fixture.writes).toHaveLength(0);
  await expect(page.getByRole("checkbox", { name: "Нэн тэргүүнд Zucchini", exact: true })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Нэн тэргүүнд Apples", exact: true }).check();
  await expect(names).toHaveText(["Apples", "bread", "Coffee", "Zucchini", "Avocado", "Soap"]);
  await page.getByRole("checkbox", { name: "Марк bread бүрэн бүтэн", exact: true }).check();
  await expect(names).toHaveText(["Apples", "Coffee", "Zucchini", "Avocado", "bread", "Soap"]);
  await expect(page.getByRole("checkbox", { name: "Нэн тэргүүнд bread", exact: true })).toBeChecked();
  await page.getByRole("checkbox", { name: "Нэн тэргүүнд Avocado", exact: true }).uncheck();
  await expect(names).toHaveText(["Apples", "Coffee", "Zucchini", "Avocado", "bread", "Soap"]);
  await page.getByRole("checkbox", { name: "Марк bread бүрэн бус", exact: true }).uncheck();
  await expect(names).toHaveText(["Apples", "bread", "Coffee", "Zucchini", "Avocado", "Soap"]);
  await page.getByRole("checkbox", { name: "Нэн тэргүүнд Apples", exact: true }).uncheck();
  await expect(names).toHaveText(["bread", "Coffee", "Zucchini", "Apples", "Avocado", "Soap"]);
  await page.getByRole("button", { name: "Засах Coffee", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Өргөдлөлт", exact: true })).toBeChecked();
  await page.getByLabel("Бүтээмж", { exact: true }).fill("Apricots");
  await page.getByRole("button", { name: "Бүтээгдэхүүнийг хадгалах", exact: true }).click();
  await expect(names).toHaveText(["Apricots", "bread", "Zucchini", "Apples", "Avocado", "Soap"]);
  await expect(page.getByRole("link", { name: "Худалдан авах холбоосыг нээх Apricots" })).toHaveAttribute("href", "https://shop.example/coffee");
  await expect(page.getByText(/Нийт тооцоолсон:/)).toContainText("10,000");
  await page.getByRole("button", { name: "Үзэх жагсаалтын элементийг нэмэх", exact: true }).click();
  await page.getByLabel("Бүтээмж", { exact: true }).fill("Dates");
  await page.getByRole("checkbox", { name: "Өргөдлөлт", exact: true }).check();
  await page.getByRole("button", { name: "Бүтээгдэхүүн нэмэх", exact: true }).click();
  const order = ["Apricots", "bread", "Dates", "Zucchini", "Apples", "Avocado", "Soap"];
  await expect(names).toHaveText(order);
  await expect(page.getByText("Бүх тэмдэглэлийг синхронижуулсан", { exact: true })).toBeVisible();
  expect(fixture.cloud().notes[0].items.find(item => item.text === "Dates")?.priority).toBe(true);
  expect(fixture.cloud().notes[0].items.find(item => item.id === "avocado")?.priority).toBe(false);
  const beforeReload = fixture.writes.length;
  await page.reload();
  await expect(names).toHaveText(order);
  await expect(page.getByRole("checkbox", { name: "Нэн тэргүүнд Dates", exact: true })).toBeChecked();
  expect(fixture.writes).toHaveLength(beforeReload);
  fixture.setCloud({
    ...fixture.cloud(),
    updatedAt: new Date(Date.now() + 1000).toISOString(),
    notes: fixture.cloud().notes.map(note => ({ ...note, items: note.items.map(item =>
      item.id === "zucchini" || item.id === "apples" ? { ...item, priority: true } : item,
    ) })),
  });
  await page.getByRole("main").getByRole("button", { name: "Синк дахин хийх", exact: true }).click();
  await expect(names).toHaveText(["Apples", "Apricots", "bread", "Dates", "Zucchini", "Avocado", "Soap"]);
  await expect(page.getByRole("checkbox", { name: "Нэн тэргүүнд Zucchini", exact: true })).toBeChecked();
  expect(fixture.writes).toHaveLength(beforeReload);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/tmp/life-buylist-priority-mobile.png", fullPage: true });
  expect(errors).toEqual([]);
});

test.describe("touch notes", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("touch dragging sets priority and the compact list fits small screens", async ({ page, context }) => {
    const fixture = await notesFixture(context);
    await page.goto("/notes");
    await expect(titles(page)).toHaveCount(3);
    const handle = page.getByRole("button", { name: "Дахин захиалгалах Ideas", exact: true });
    await handle.evaluate(node => node.scrollIntoView({ block: "center" }));
    const from = (await handle.boundingBox())!;
    const to = (await page.getByRole("button", { name: "Дахин захиалгалах Shopping", exact: true }).boundingBox())!;
    const session = await context.newCDPSession(page);
    const x = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    const endY = to.y + to.height / 2 - 10;
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
    for (let step = 1; step <= 24; step++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x, y: startY + (endY - startY) * step / 24 }],
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(titles(page)).toHaveText(["Ideas", "Shopping", "Work"]);
    await expect.poll(() => fixture.cloud().notes[0].id).toBe("ideas");
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "/tmp/life-notes-priority-mobile.png", fullPage: true });
    await page.getByRole("link", { name: "Нээх Shopping", exact: true }).click();
    await expect(page.getByLabel("тэмдэглэлийн текст", { exact: true })).toBeVisible();
    await page.screenshot({ path: "/tmp/life-note-editor-mobile.png", fullPage: true });
  });
});
