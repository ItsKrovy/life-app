import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type WebSocketRoute } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import type { SaveContext } from "../src/lib/coordinator-client";
import type { ElectricityData } from "../src/modules/electricity/lib/types";

const origin = "http://127.0.0.1:3102";
const pathname = "electricity/data.json";

async function authenticate(context: BrowserContext) {
  await context.addCookies([{ name: "life_session", value: createHash("sha256")
    .update("mnt-session-v1:fixture-password").digest("hex"), url: origin, httpOnly: true }]);
}

test("the hub reminds at 21:00 and a late reading closes the cycle with an estimate", async ({ page, context }) => {
  await authenticate(context);
  await page.clock.install({ time: new Date("2027-01-15T12:58:00Z") });
  await page.goto("/electricity");
  const date = page.getByLabel("Заалт авсан огноо");
  const register = page.getByLabel("Тоолуурын нийт заалт (кВт·ц)", { exact: true });
  const save = page.getByRole("button", { name: "Заалт хадгалах", exact: true });
  const reminder = page.getByText("Цахилгааны заалт оруулах цаг боллоо.", { exact: true });
  await date.fill("2026-12-15");
  await register.fill("800");
  await save.click();
  await expect(page.getByRole("region", { name: "Заалтын түүх" })).toContainText("800 кВт·ц");
  await expect(reminder).toHaveCount(0);

  await page.goto("/");
  await page.clock.fastForward("02:00");
  await expect(reminder).toBeVisible();
  await page.getByRole("link", { name: "Заалт оруулах", exact: true }).click();
  await expect(page).toHaveURL(/\/electricity#electricity-reading$/);
  await page.clock.fastForward(2 * 86_400_000);
  await date.fill("2027-01-17");
  await register.fill("1130");
  await save.click();

  const cycles = page.getByRole("region", { name: "Төлбөрийн мөчлөг" });
  const [progress, closed] = [cycles.getByRole("listitem").nth(0), cycles.getByRole("listitem").nth(1)];
  await expect(progress).toContainText("2027-01-15 – 2027-01-17");
  await expect(progress).toContainText("20 кВт·ц · Мөчлөг үргэлжилж байна");
  await expect(closed).toContainText("2026-12-15 – 2027-01-15");
  await expect(closed).toContainText("Тооцоолсон хэрэглээ · 310 кВт·ц · Бүтэн мөчлөг · Төлбөр гараагүй");
  await expect(reminder).toHaveCount(0);
});

test("a phone can open Utilities and manage dated decimal readings, including a reset", async ({ page, context }) => {
  await authenticate(context);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.clock.setFixedTime(new Date("2026-12-02T16:05:00Z"));
  await page.goto("/");
  await page.getByRole("button", { name: "Бусад", exact: true }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Цахилгааны хэрэглээ", exact: true }).click();
  await expect(page).toHaveURL(/\/electricity$/);
  const date = page.getByLabel("Заалт авсан огноо");
  const register = page.getByLabel("Тоолуурын нийт заалт (кВт·ц)", { exact: true });
  const save = page.getByRole("button", { name: "Заалт хадгалах", exact: true });
  const history = page.getByRole("region", { name: "Заалтын түүх" });
  await expect(date).toHaveValue("2026-12-03");
  await expect(history).toContainText("Эхний заалтаа нэмнэ үү.");
  async function fill(day: string, reading: string) {
    await date.fill(day);
    await register.fill(reading);
  }

  await fill("2026-10-28", "100,5");
  await register.press("Enter");
  await expect(history).toContainText("100.5 кВт·ц · Суурь заалт");
  await fill("2026-11-07", "120.5");
  await save.click();
  await expect(page.getByRole("row", { name: /2026-10/ }).getByRole("cell", { name: /^8 / })).toBeVisible();
  await expect(page.getByRole("row", { name: /2026-11/ }).getByRole("cell", { name: /^12 / })).toBeVisible();
  await expect(page.getByRole("row", { name: /2026-11/ })).toContainText("Тооцоолсон");

  await fill("2026-11-02", "121");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("дараагийн заалт");
  await register.fill("120.5");
  await save.click();
  await expect(page.getByText("0 кВт·ц", { exact: true })).toBeVisible();

  await date.fill("2026-11-02");
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Хадгалсан заалтыг засах" }).click();
  await expect(register).toBeFocused();
  await register.fill("115.5");
  await page.getByRole("button", { name: "Засварыг хадгалах", exact: true }).click();
  await expect(history.getByRole("listitem")).toHaveCount(3);

  await fill("2026-11-09", "2.75");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("шинэ цуваа");
  await page.getByRole("checkbox", { name: /шинэ цуваа эхлүүлэх/ }).check();
  await page.getByRole("button", { name: "Шинэ цувааны суурь хадгалах" }).click();
  await fill("2026-11-12", "8.75");
  await save.click();
  await expect(page.getByText("2 кВт·ц/хоног", { exact: true })).toBeVisible();
  await expect(page.getByText(/Хамрагдсан 13 хоног/)).toBeVisible();

  await page.reload();
  await expect(history).toContainText("2.75 кВт·ц · Суурь заалт");
  await expect(history.getByRole("listitem")).toHaveCount(5);
  page.once("dialog", dialog => dialog.accept());
  await history.getByRole("button", { name: "2026-11-12-ны заалтыг устгах" }).click();
  await expect(history.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByText(/Хамрагдсан 10 хоног/)).toBeVisible();

  for (const theme of ["Гэрэлтэй", "Бараан"]) {
    await page.getByRole("button", { name: `${theme} горимд шилжих` }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  }
});

test("conditional saves refresh a second web client via Pusher without echoing the read", async ({ browser, context, page }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  let cloud: ElectricityData | undefined;
  let revision = 1;
  const sockets = new Set<WebSocketRoute>();
  const writes: SaveContext[] = [];
  const reads = { phone: 0, desktop: 0 };
  const invalidate = (operationId: string) => {
    for (const socket of sockets) socket.send(JSON.stringify({
      event: "document-changed", channel: "spend", data: JSON.stringify({ pathname, operationId }),
    }));
  };

  async function mockServices(client: BrowserContext, device: keyof typeof reads) {
    await authenticate(client);
    // Both Pusher sockets are simulated locally, including on loopback-only runners.
    await client.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => true }));
    await client.routeWebSocket("wss://ws-*.pusher.com/app/**", socket => {
      socket.onClose(() => sockets.delete(socket));
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw));
        if (message.event === "pusher:subscribe" && message.data.channel === "spend") {
          sockets.add(socket);
          socket.send(JSON.stringify({ event: "pusher_internal:subscription_succeeded", channel: "spend", data: "{}" }));
        }
      });
      socket.send(JSON.stringify({ event: "pusher:connection_established", data: JSON.stringify({ socket_id: "1.1", activity_timeout: 120 }) }));
    });
    await client.route("**/_serverFn/**", async route => {
      const url = new URL(route.request().url());
      const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
      const payload = route.request().postData() ?? url.searchParams.get("payload");
      const input = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value: ElectricityData; context: SaveContext } } : null;
      const version = { generation: "electricity-fixture", revision };
      const service = { configured: true, connected: true };
      let result: unknown;
      let operationId: string | undefined;
      if (name.includes("getRealtimeConfig")) result = { enabled: true, key: "fixture", cluster: "ap1", channel: "spend" };
      else if (name.includes("getStorageStatus")) result = { blob: service, supabase: service, coordinator: service };
      else if (name.includes("getBlobStatus")) result = service;
      else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
      else if (name.includes("loadJsonBlob")) {
        const electricity = input?.data.pathname === pathname;
        if (electricity) reads[device]++;
        result = { ok: true, version, envelope: electricity && cloud ? { updatedAt: cloud.updatedAt, data: cloud } : null };
      } else if (name.includes("saveJsonBlob") && input?.data.pathname === pathname) {
        expect(input.data.context.expected).toEqual(version);
        operationId = input.data.context.operationId;
        expect(operationId).toMatch(/^[\da-f-]{36}$/);
        writes.push(input.data.context);
        cloud = input.data.value;
        result = { ok: true, updatedAt: cloud.updatedAt, value: cloud, version: { ...version, revision: ++revision } };
      } else { await route.continue(); return; }
      await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
        body: serverResult(result) });
      if (operationId) {
        invalidate(operationId);
        invalidate(operationId);
      }
    });
  }

  try {
    await Promise.all([mockServices(phone, "phone"), mockServices(context, "desktop")]);
    const mobile = await phone.newPage();
    const time = new Date("2026-12-02T16:05:00Z");
    await Promise.all([mobile.clock.setFixedTime(time), page.clock.setFixedTime(time)]);
    await Promise.all([mobile.goto("/electricity"), page.goto("/status")]);
    await page.getByRole("navigation", { name: "Хэрэгслүүд", exact: true }).getByRole("link", { name: "Цахилгаан" }).click();
    await expect(page).toHaveURL(/\/electricity$/);
    const synced = "Заалтуудыг синк хийлээ.";
    await expect(mobile.getByText(synced)).toBeVisible();
    await expect(page.getByText(synced)).toBeVisible();
    await expect.poll(() => sockets.size).toBe(2);

    const draft = page.getByLabel("Тоолуурын нийт заалт (кВт·ц)", { exact: true });
    await draft.fill("123.45");
    await mobile.getByLabel("Заалт авсан огноо").fill("2026-11-02");
    await mobile.getByLabel("Тоолуурын нийт заалт (кВт·ц)", { exact: true }).fill("120.5");
    await mobile.getByRole("button", { name: "Заалт хадгалах", exact: true }).click();
    await expect(page.getByRole("region", { name: "Заалтын түүх" })).toContainText("120.5 кВт·ц");
    await expect(draft).toHaveValue("123.45");
    await expect(mobile.getByText(synced)).toBeVisible();
    expect(cloud?.series[0].readings[0].kwh).toBe(120.5);
    expect(writes).toHaveLength(1);

    const operation = writes[0].operationId;
    const beforeReplay = reads.desktop;
    invalidate(operation);
    await page.clock.fastForward(1_000);
    expect(reads.desktop).toBe(beforeReplay);
    await page.getByRole("button", { name: "Заалтуудыг шинэчлэх", exact: true }).click();
    await expect.poll(() => reads.desktop).toBeGreaterThan(beforeReplay);
    await expect(draft).toHaveValue("123.45");
    await expect(page.getByText(synced)).toBeVisible();
    expect(writes).toHaveLength(1);
  } finally {
    await phone.close();
  }
});
