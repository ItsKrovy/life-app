import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import type { LifeInboxMutation, LifeInboxQuery, SystemMessage } from "../src/modules/life-inbox/lib/types";

test("mobile routes require authentication and help reports server capabilities", async ({ request }) => {
  const commands = "/api/kotlin?module=quick-command";
  const headers = { "x-mobile-secret": "fixture-mobile" };
  expect((await request.get(commands)).status()).toBe(401);
  expect((await request.get("/api/kotlin?module=life-inbox")).status()).toBe(401);

  for (const module of ["fasting", "movies", "notes"]) {
    const url = `/api/kotlin?module=${module}`;
    expect((await request.get(url, { headers })).status()).toBe(404);
    expect((await request.post(url, { headers, data: {} })).status()).toBe(404);
  }

  const catalog = await request.get(commands, { headers });
  expect(catalog.ok()).toBe(true);
  const reference = await catalog.json();
  expect(reference.available).toBe(false);
  expect(reference.commands.filter((command: { available: boolean }) => command.available).map((command: { code: string }) => command.code)).toEqual(["99"]);

  const reply = await request.post(commands, { headers, data: {
    version: 1, operationId: "4".repeat(32), command: "HELP",
    submittedAt: new Date().toISOString(), timezone: "Asia/Ulaanbaatar", source: "android-notification",
  } });
  expect(reply.ok()).toBe(true);
  expect(await reply.json()).toMatchObject({ version: 1, ok: true, code: "99", operationId: "4".repeat(32) });
});

test("Inbox filters and pages history, updates read state, and refreshes on an invalidation", async ({ context, page }) => {
  await context.addCookies([{
    name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true,
  }]);
  const recent: SystemMessage = {
    id: "notice-1", module: "spend", type: "expense-tracking", severity: "warning",
    title: "Бүртгэл унтраалттай", body: "Унтраасан бүртгэлийг тохиргооноос асаана уу.",
    createdAt: "2026-12-03T13:05:00Z", readAt: null,
    actions: [{ id: "open-module", label: "Зарлага нээх", module: "spend" }],
  };
  const older: SystemMessage = {
    id: "notice-2", module: "electricity", type: "reading", severity: "info",
    title: "Цахилгааны заалт", body: "15.3 kWh", createdAt: "2026-12-02T01:00:00Z", readAt: "2026-12-02T02:00:00Z",
  };
  let reminder = { enabled: false, hours: 6 };
  const writes: LifeInboxMutation[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));

  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    let result: unknown;
    if (name.includes("getLifeInbox")) {
      const query = (payload ? fromJSON(JSON.parse(payload)) : { data: {} }) as { data: LifeInboxQuery };
      const matching = [recent, older].filter(message =>
        (!query.data.messageModule || message.module === query.data.messageModule) &&
        (!query.data.severity || message.severity === query.data.severity));
      result = {
        version: 1, messages: matching.slice(query.data.cursor ? 1 : 0, query.data.cursor ? 2 : 1),
        unreadCount: recent.readAt === null ? 1 : 0, reminder, modules: ["spend", "electricity"],
        nextCursor: !query.data.cursor && matching.length > 1 ? "page-two" : null,
      };
    } else if (name.includes("updateLifeInbox")) {
      const { data } = fromJSON(JSON.parse(payload!)) as { data: LifeInboxMutation };
      writes.push(data);
      if (data.kind === "read") recent.readAt = data.read ? "2026-12-03T13:06:00Z" : null;
      if (data.kind === "reminder") reminder = { enabled: data.enabled, hours: data.hours };
      result = { version: 1, ok: true };
    } else if (name.includes("getQuickCommandCatalog")) {
      result = {
        version: 1, available: true,
        commands: [{ code: "01", name: "Тоолуурын заалт", available: true, aliases: ["meter"], usage: "meter <kWh>",
          description: "Цахилгааны тоолуурын заалт бүртгэх", examples: ["meter 15.3"] }],
        history: [{ operationId: "1".repeat(32), command: "01 meter", code: "01", submittedAt: "2026-12-03T13:07:00Z",
          executedAt: "2026-12-03T13:08:00Z", source: "android-notification", status: "completed", message: "Заалт бүртгэгдлээ." }],
      };
    } else {
      return route.continue();
    }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult(result) });
  });

  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: (text: string) => { sessionStorage.setItem("test-clipboard", text); return Promise.resolve(); } },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/life-inbox");
  await expect(page.getByText("1 уншаагүй", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Зарлага нээх" })).toHaveAttribute("href", "/spend");
  await page.getByRole("button", { name: "Уншсанаар тэмдэглэх" }).click();
  await expect(page.getByText("0 уншаагүй", { exact: true })).toBeVisible();
  expect(writes[0]).toEqual({ version: 1, kind: "read", messageId: recent.id, read: true });
  await page.getByRole("button", { name: "Өмнөх мэдэгдлүүд" }).click();
  await expect(page.getByText("15.3 kWh")).toBeVisible();
  await page.evaluate(async () => {
    const path = "/src/lib/sync-registry.ts";
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["life-inbox/data.json"]);
  });
  await expect(page.getByText("15.3 kWh")).toBeVisible();
  await page.getByRole("combobox", { name: "Бүх түвшин" }).click();
  await page.getByRole("option", { name: "Мэдээлэл", exact: true }).click();
  await expect(page.getByText("15.3 kWh")).toBeVisible();
  await expect(page.getByRole("heading", { name: recent.title, exact: true })).toHaveCount(0);

  await page.getByRole("switch", { name: "Сануулах" }).click();
  await page.getByLabel("Хугацаа, цагаар").fill("12");
  await page.evaluate(async () => {
    const path = "/src/lib/sync-registry.ts";
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["life-inbox/data.json"]);
  });
  await expect(page.getByLabel("Хугацаа, цагаар")).toHaveValue("12");
  await page.getByRole("button", { name: "Хадгалах", exact: true }).click();
  await expect.poll(() => reminder).toEqual({ enabled: true, hours: 12 });

  await page.getByRole("link", { name: "Шуурхай команд", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Командын лавлах" })).toBeVisible();
  await expect(page.getByText("Заалт бүртгэгдлээ.")).toBeVisible();
  await page.getByRole("button", { name: "meter 15.3 командыг хуулах" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("test-clipboard"))).toBe("meter 15.3");
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(errors).toEqual([]);
});
