import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { applyElectricityBalance } from "../src/modules/subscriptions/lib/electricity";
import { createDefaultSubscriptionsData, type SubscriptionsData } from "../src/modules/subscriptions/lib/types";

test("link electricity SMS and preserve an arriving balance when saving an open editor", async ({ context, page }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud: SubscriptionsData = { ...createDefaultSubscriptionsData(), updatedAt: "2026-10-01T00:00:00Z", bills: [{
    id: "power", name: "Electricity", amount: 50000, currency: "MNT", category: "Utilities",
    frequency: "monthly", nextDue: "2026-10-25", anchorDay: 25, paused: false, essential: true,
    autopay: true, notes: "",
  }] };
  let writes = 0;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const input = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: SubscriptionsData } } : null;
    let result: unknown;
    if (name.includes("getRealtimeConfig")) result = null;
    else if (name.includes("getBillRates")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true, envelope: input?.data.pathname === "subscriptions/data.json"
      ? { data: cloud, updatedAt: cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && input?.data.pathname === "subscriptions/data.json") {
      writes++;
      cloud = input.data.value!;
      result = { ok: true, value: cloud, updatedAt: cloud.updatedAt };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.goto("/subscriptions");
  await page.getByRole("button", { name: "Засах Electricity", exact: true }).click();
  await page.getByLabel("Цахилгаан эрчим хүчний дансны код (зөвчтэй)").fill("2162264");
  await page.getByRole("button", { name: "Хуулийн төслийг хадгалах", exact: true }).click();
  await expect.poll(() => writes).toBe(1);
  await expect(page.getByText("Үүлд хадгалагдсан өөрчлөлтүүд", { exact: true })).toBeVisible();
  await expect(page.getByText("Awaiting electricity bill · using estimated amount", { exact: true })).toBeVisible();
  expect(cloud.bills[0].electricityAccountCode).toBe("2162264");
  await page.getByRole("button", { name: "Засах Electricity", exact: true }).click();
  await page.getByLabel("Санамж бичиг (зөвчлөх боломжгүй)", { exact: true }).fill("Edited while SMS arrives");
  cloud = applyElectricityBalance(cloud, { accountCode: "2162264", balance: 6932 }, new Date("2026-10-17T02:00:00Z")).data;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Outstanding balance from SMS · checked 2026-10-17", { exact: true })).toBeAttached();
  await page.getByRole("button", { name: "Хуулийн төслийг хадгалах", exact: true }).click();
  await expect.poll(() => writes).toBe(2);
  expect(cloud.bills[0].amount).toBe(6932);
  expect(cloud.bills[0].notes).toBe("Edited while SMS arrives");
  expect(cloud.bills[0].nextDue).toBe("2026-10-25");
  expect(cloud.payments).toHaveLength(0);
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
