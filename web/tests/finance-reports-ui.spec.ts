import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { SavedFinanceOverview } from "../src/modules/ai/lib/types";

test("email overview uses a stable request across interrupted submissions and resumes a saved job", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.route("**/api/reports/status", route => route.fulfill({ json: { enabled: true, missing: [], reports: [] } }));
  let saved: SavedFinanceOverview | null = null;
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) : null;
    let result: unknown;
    if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadJsonBlob")) result = {
      ok: true,
      envelope: request?.data.pathname === "ai/data.json"
        ? { data: { overview: saved }, updatedAt: saved?.createdAt ?? "1970-01-01T00:00:00.000Z" }
        : null,
    };
    else return route.continue();
    await route.fulfill({
      headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });
  const ids: string[] = [];
  await page.route("**/api/reports/request", async route => {
    ids.push(route.request().postDataJSON().requestId);
    if (ids.length === 1) await route.abort();
    else await route.fulfill({ json: { ok: true, report: { id: "saved-report-00001", deliveryStatus: "pending" } } });
  });
  let retries = 0;
  await page.route("**/api/reports/retry", async route => {
    expect(route.request().postDataJSON()).toEqual({ reportId: "saved-report-00001" }); retries++;
    saved = {
      id: "saved-report-00001", createdAt: "2026-11-21T02:00:00.000Z", start: "2026-11-14",
      cutoff: "2026-11-21T02:00:00.000Z", timezone: "Asia/Ulaanbaatar",
      sections: [{ title: "Overview", paragraphs: ["Weekly purchase spending was 200,000 ₮."] }],
      reportText: "Complete finance report",
    };
    await route.fulfill({ json: { ok: true, report: { id: "saved-report-00001", deliveryStatus: "accepted" } } });
  });
  await page.goto("/spend");
  await expect(page.getByRole("button", { name: "Тоймыг имэйлээр илгээх", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Гүйлгээ", exact: true }).click();
  await expect(page.getByRole("button", { name: "Тоймыг имэйлээр илгээх", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "AI санхүүгийн ерөнхий мэдээлэл", exact: true }).click();
  await expect(page).toHaveURL(/\/ai\/finance-overview$/);
  const button = page.getByRole("button", { name: "Тоймыг имэйлээр илгээх", exact: true });
  await expect(button).toBeEnabled();
  await expect(page.getByText("Санхүүгийн ерөнхий үзэл баримтлал хадгалагдаагүй байна.")).toBeVisible();
  page.once("dialog", async dialog => {
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toBe("Та итгэлтэй байна уу?");
    await dialog.dismiss();
  });
  await button.click();
  expect(ids).toHaveLength(0);
  expect(await page.evaluate(() => sessionStorage.getItem("life:finance-email-request-v1"))).toBeNull();
  page.on("dialog", async dialog => {
    expect(dialog.message()).toBe("Та итгэлтэй байна уу?");
    await dialog.accept();
  });
  await button.click();
  await page.getByRole("button", { name: "Имэйлийн хүсэлтээ дахин туршаарай", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Request хадгалсан" })).toBeVisible();
  expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]);
  await page.reload();
  await page.getByRole("button", { name: "Имэйлийн хүсэлтээ дахин туршаарай", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Тойм accepted for email delivery" })).toBeVisible();
  await expect(page.getByText("Weekly purchase spending was 200,000 ₮.")).toBeVisible();
  expect(retries).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("life:finance-email-request-v1"))).toBeNull();

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Хамгийн сүүлд хадгалагдсан ерөнхий мэдээ" })).toBeVisible();
  await expect(page.getByText("Weekly purchase spending was 200,000 ₮.")).toBeVisible();
  await page.getByRole("link", { name: "Нээх Санхүү", exact: true }).click();
  await expect(page).toHaveURL(/\/finance$/);
  await page.getByRole("link", { name: "AI санхүүгийн ерөнхий мэдээлэл", exact: true }).click();
  await expect(page).toHaveURL(/\/ai\/finance-overview$/);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole("button", { name: /Use (light|dark) theme/ }).click();
  await expect(page.getByText("Weekly purchase spending was 200,000 ₮.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("unconfigured reports are visibly disabled and raw endpoints reject unauthenticated requests", async ({ page, request }) => {
  const response = await request.post("/api/reports/request", { data: { requestId: "request-without-auth" } });
  expect(response.status()).toBe(401);
  const mobile = await request.post("/api/reports/request", { data: { requestId: "mobile-setup-request" }, headers: { "x-mobile-secret": "fixture-mobile" } });
  expect(mobile.status()).toBe(503);
  await page.context().addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.goto("/ai/finance-overview");
  await expect(page.getByRole("button", { name: "Тоймыг имэйлээр илгээх", exact: true })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Санхүүгийн имэйлийн тохируулга хүлээж байна." })).toBeVisible();
});
