import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { normalizeNotesData, type NotesData } from "../src/modules/notes/lib/types";

async function notesFixture(context: BrowserContext) {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true,
  }]);
  let cloud = normalizeNotesData({ updatedAt: "2026-10-23T12:00:00.000Z", notes: [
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
  return { writes, cloud: () => cloud };
}

const titles = (page: Page) => page.getByRole("list", { name: "Notes by priority" }).getByRole("heading");

async function dragToTop(page: Page, name: string) {
  const handle = page.getByRole("button", { name: `Reorder ${name}`, exact: true });
  const from = (await handle.boundingBox())!;
  const to = (await page.getByRole("button", { name: "Reorder Shopping", exact: true }).boundingBox())!;
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2 - 10, { steps: 24 });
}

test("notes start as compact entries, open into an editor, and stay closed on returning and reloading", async ({ page, context }) => {
  const fixture = await notesFixture(context);
  await page.goto("/notes");
  await expect(titles(page)).toHaveText(["Shopping", "Ideas", "Work"]);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  expect(fixture.writes).toHaveLength(0);
  await page.getByRole("link", { name: "Open Shopping", exact: true }).click();
  await expect(page).toHaveURL(/\/notes\/shopping$/);
  await expect(page.getByLabel("Note text", { exact: true })).toHaveValue("Pick up groceries");
  await expect(page.getByRole("link", { name: "Open Ideas", exact: true })).toHaveCount(0);
  await page.getByLabel("Note title", { exact: true }).fill("Weekend shopping");
  await page.getByLabel("Note text", { exact: true }).fill("Bring reusable bags");
  await page.getByRole("checkbox", { name: "Mark Milk complete", exact: true }).check();
  await page.getByRole("button", { name: "Add checklist item", exact: true }).click();
  await page.getByLabel("Item", { exact: true }).fill("Coffee");
  await page.getByLabel("Purchase link (optional)").fill("https://shop.example/coffee");
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByRole("link", { name: "Back to notes", exact: true }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open Weekend shopping", exact: true })).toContainText("Bring reusable bags");
  await expect.poll(() => fixture.cloud().notes[0].items.length).toBe(2);
  expect(fixture.cloud().notes[0].items[0].checked).toBe(true);
  await page.reload();
  await expect(titles(page)).toHaveText(["Weekend shopping", "Ideas", "Work"]);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("link", { name: "Open Weekend shopping", exact: true }).click();
  await expect(page.getByLabel("Note text", { exact: true })).toHaveValue("Bring reusable bags");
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
  const handle = page.getByRole("button", { name: "Reorder Ideas", exact: true });
  await handle.focus();
  await page.keyboard.press("Home");
  await expect(titles(page)).toHaveText(["Ideas", "Work", "Shopping"]);
  await expect(handle).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(titles(page)).toHaveText(["Work", "Ideas", "Shopping"]);
  await expect.poll(() => fixture.cloud().notes[1].id).toBe("ideas");
  await page.getByRole("button", { name: "New note", exact: true }).click();
  await expect(page.getByLabel("Note title", { exact: true })).toBeFocused();
  await page.getByLabel("Note title", { exact: true }).fill("First priority");
  await page.getByRole("link", { name: "Back to notes", exact: true }).click();
  await expect(titles(page)).toHaveText(["First priority", "Work", "Ideas", "Shopping"]);
  await page.getByRole("link", { name: "Open First priority", exact: true }).click();
  await page.getByRole("button", { name: "Delete First priority", exact: true }).click();
  await page.getByRole("button", { name: "Keep note", exact: true }).click();
  await expect(page.getByLabel("Note title", { exact: true })).toHaveValue("First priority");
  await page.getByRole("button", { name: "Delete First priority", exact: true }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(titles(page)).toHaveText(["Work", "Ideas", "Shopping"]);
  expect(errors).toEqual([]);
});

test.describe("touch notes", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("touch dragging sets priority and the compact list fits small screens", async ({ page, context }) => {
    const fixture = await notesFixture(context);
    await page.goto("/notes");
    await expect(titles(page)).toHaveCount(3);
    const from = (await page.getByRole("button", { name: "Reorder Ideas", exact: true }).boundingBox())!;
    const to = (await page.getByRole("button", { name: "Reorder Shopping", exact: true }).boundingBox())!;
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
    await page.getByRole("link", { name: "Open Shopping", exact: true }).click();
    await expect(page.getByLabel("Note text", { exact: true })).toBeVisible();
    await page.screenshot({ path: "/tmp/life-note-editor-mobile.png", fullPage: true });
  });
});
