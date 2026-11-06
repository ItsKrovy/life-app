import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

test("email overview uses a stable request across interrupted submissions and resumes a saved job", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.route("**/api/reports/status", route => route.fulfill({ json: { enabled: true, missing: [], reports: [] } }));
  const ids: string[] = [];
  await page.route("**/api/reports/request", async route => {
    ids.push(route.request().postDataJSON().requestId);
    if (ids.length === 1) await route.abort();
    else await route.fulfill({ json: { ok: true, report: { id: "saved-report-00001", deliveryStatus: "pending" } } });
  });
  let retries = 0;
  await page.route("**/api/reports/retry", async route => {
    expect(route.request().postDataJSON()).toEqual({ reportId: "saved-report-00001" }); retries++;
    await route.fulfill({ json: { ok: true, report: { id: "saved-report-00001", deliveryStatus: "accepted" } } });
  });
  await page.goto("/spend");
  const button = page.getByRole("button", { name: "Email overview now", exact: true });
  await expect(button).toBeEnabled(); await button.click();
  await page.getByRole("button", { name: "Retry email request", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Request saved" })).toBeVisible();
  expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]);
  await page.reload();
  await page.getByRole("button", { name: "Retry email request", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Overview accepted for email delivery" })).toBeVisible();
  expect(retries).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("life:finance-email-request-v1"))).toBeNull();
});

test("unconfigured reports are visibly disabled and raw endpoints reject unauthenticated requests", async ({ page, request }) => {
  const response = await request.post("/api/reports/request", { data: { requestId: "request-without-auth" } });
  expect(response.status()).toBe(401);
  const mobile = await request.post("/api/reports/request", { data: { requestId: "mobile-setup-request" }, headers: { "x-mobile-secret": "fixture-mobile" } });
  expect(mobile.status()).toBe(503);
  await page.context().addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await page.goto("/spend");
  await expect(page.getByRole("button", { name: "Email overview now", exact: true })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Finance email setup is pending." })).toBeVisible();
});
