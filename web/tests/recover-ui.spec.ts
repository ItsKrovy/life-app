import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { addExpense } from "../src/modules/spend/lib/apply-expense";
import { setIncomeRecovered } from "../src/modules/spend/lib/recover-expense";
import { survivalSnapshot } from "../src/modules/spend/lib/revenue";
import { applySms } from "../src/modules/spend/lib/sms";
import {
  createDefaultAppData,
  isRecoveryIncome,
  type AppData,
} from "../src/modules/spend/types";

test.use({ timezoneId: "Asia/Ulaanbaatar" });

test("Recover in the three-dot menu offsets all spending with the full income, persists, undoes, and refreshes without echo", async ({
  page,
  context,
}) => {
  const now = new Date("2026-10-28T04:00:00Z");
  let cloud = addExpense(
    {
      ...createDefaultAppData(),
      updatedAt: now.toISOString(),
      revenue: {
        payday: 22,
        setupMode: "balance",
        spendFrom: "2026-10-28",
        endDate: "2026-11-16",
        entries: [
          {
            id: "cycle",
            amount: 1_000_000,
            receivedOn: "2026-10-28",
            createdAt: now.toISOString(),
          },
        ],
      },
      budget: { dailyLimit: 50_000, updatedAt: now.toISOString() },
    },
    {
      id: "loan",
      amount: 400_000,
      category: "other",
      note: "Lent to friends",
      date: "2026-10-28",
    },
    now,
  ).data;
  cloud = addExpense(
    cloud,
    {
      id: "other",
      amount: 200_000,
      category: "shopping",
      note: "Other spending",
      date: "2026-10-28",
    },
    now,
  ).data;
  cloud = applySms(
    cloud,
    "110*****02 has been credited with 500,000.00. Date: 2026-10-28. Remarks: Loan repaid Balance: 900,000.00,",
    now,
  ).data;
  const writes: AppData[] = [];
  await context.addCookies([
    {
      name: "life_session",
      value: createHash("sha256")
        .update("mnt-session-v1:fixture-password")
        .digest("hex"),
      url: "http://127.0.0.1:3102",
      httpOnly: true,
    },
  ]);
  await context.route("**/_serverFn/**", async (route) => {
    const url = new URL(route.request().url());
    const name = Buffer.from(
      url.pathname.split("/").pop()!,
      "base64url",
    ).toString();
    if (!name.includes("/lib/blob.functions")) {
      await route.continue();
      return;
    }
    const payload =
      route.request().postData() ?? url.searchParams.get("payload");
    const request = payload
      ? (fromJSON(JSON.parse(payload)) as {
          data: { pathname?: string; value?: AppData };
        })
      : null;
    let result: unknown;
    const service = { configured: true, connected: true };
    if (name.includes("getStorageStatus"))
      result = { blob: service, supabase: service, coordinator: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadPlannerStateFromBlob"))
      result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob"))
      result = {
        ok: true,
        envelope:
          request?.data.pathname === "spend/data.json"
            ? { updatedAt: cloud.updatedAt, data: cloud }
            : null,
      };
    else if (name.includes("saveJsonBlob")) {
      if (request?.data.pathname === "spend/data.json") {
        cloud = structuredClone(request.data.value!);
        writes.push(cloud);
      }
      result = {
        ok: true,
        updatedAt: request?.data.value?.updatedAt,
        value: request?.data.value,
      };
    } else {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-tss-serialized": "true",
      },
      body: JSON.stringify(
        toCrossJSON({ result, error: undefined, context: {} }),
      ),
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install({ time: now });
  await page.goto("/spend/transactions");
  const row = page.locator(".expense-item").filter({ hasText: "Loan repaid" });
  const actions = row.getByRole("button", {
    name: "Дэлгэрэнгүй арга хэмжээ: Loan repaid",
    exact: true,
  });
  const recover = row.getByRole("switch", { name: "Боломж авах", exact: true });
  const spending = page
    .locator(".header-stat")
    .filter({ hasText: "Цэвэр зардал · амьдралын хугацаа" })
    .locator("strong");
  await expect(spending).toHaveText("₮600,000");
  await expect(
    row.getByRole("button", { name: "Засах", exact: true }),
  ).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Устгах", exact: true }),
  ).toHaveCount(0);
  await expect(row.getByRole("button")).toHaveCount(1);
  await actions.focus();
  await actions.press("Enter");
  await expect(actions).toHaveAttribute("aria-expanded", "true");
  await expect(recover).toHaveAttribute("aria-checked", "false");
  await expect(
    row.getByRole("button", { name: "Засах", exact: true }),
  ).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Устгах", exact: true }),
  ).toHaveCount(0);
  await recover.focus();
  await recover.press("Escape");
  await expect(actions).toBeFocused();
  await expect(actions).toHaveAttribute("aria-expanded", "false");
  await actions.click();
  await recover.focus();
  await recover.press("Space");
  await expect(actions).toBeFocused();
  await expect(row.locator(".recovery-badge")).toHaveText(
    "Боломж авах · Зардлыг нөхөх",
  );
  await expect(spending).toHaveText("₮100,000");
  await expect
    .poll(() => cloud.expenses.find(isRecoveryIncome)?.recoveredAt)
    .toBeTruthy();
  expect(survivalSnapshot(cloud.revenue, cloud.expenses, now).remaining).toBe(
    900_000,
  );
  expect(cloud.selfTax.accrued).toBe(0);
  expect(cloud.bankTransactions?.[0]?.amount).toBe(500_000);
  await page.reload();
  await expect(row.locator(".recovery-badge")).toBeVisible();
  await actions.click();
  await expect(recover).toHaveAttribute("aria-checked", "true");
  await expect(
    row.getByRole("button", { name: "Буцаалт: Lent to friends", exact: true }),
  ).toHaveCount(0);
  await recover.click();
  await expect(spending).toHaveText("₮600,000");
  await expect
    .poll(() => cloud.expenses.find(isRecoveryIncome)?.recoveredAt)
    .toBeUndefined();
  expect(cloud.selfTax.accrued).toBe(0);
  expect(survivalSnapshot(cloud.revenue, cloud.expenses, now).remaining).toBe(
    900_000,
  );
  const savedWrites = writes.length;
  cloud = {
    ...setIncomeRecovered(cloud, cloud.bankTransactions![0]!.id, true, now),
    updatedAt: "2026-10-28T05:00:00Z",
  };
  await page.evaluate(async () => {
    const path = "/src/lib/sync-registry.ts";
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["spend/data.json"]);
  });
  await expect(row.locator(".recovery-badge")).toBeVisible();
  await expect(spending).toHaveText("₮100,000");
  await page.clock.runFor(1500);
  expect(writes).toHaveLength(savedWrites);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await actions.click();
    await expect(recover).toHaveAttribute("aria-checked", "true");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    const bounds = await row.getByRole("group").boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.getByRole("heading", { name: "Гүйлгээ", level: 1 }).click();
    await expect(actions).toHaveAttribute("aria-expanded", "false");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await actions.click();
  await page.screenshot({
    path: "/tmp/life-recover-menu-mobile.png",
    fullPage: true,
  });

  const creditedAt = new Date("2026-10-28T05:01:00Z");
  const credit = applySms(
    cloud,
    "110*****02 has been credited with 200,000.00. Date: 2026-10-28. Remarks: Extra repayment Balance: 1,100,000.00,",
    creditedAt,
  );
  cloud = { ...credit.data, updatedAt: creditedAt.toISOString() };
  await page.goto("/spend");
  const hero = page.getByRole("region", {
    name: "Хамгийн сүүлд мэдээлсэн банкны үлдэгдэл",
  });
  await expect(hero.locator(".v2-balance-value")).toHaveText("₮1,100,000");
  await expect(hero.getByText("₮0 -г үрсэн", { exact: true })).toBeVisible();
  await expect(
    hero.getByText("Төсвийн 0%-ийг ашигласан", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator(".overview-metric")
      .filter({ hasText: "Өнөөдрийн хязгаар" })
      .locator("strong"),
  ).toHaveText("₮55,000");

  const spentAt = new Date("2026-10-30T05:01:00Z");
  const purchase = applySms(
    cloud,
    "110*****02 has been debited with 55,000.00. Date: 2026-10-30. Remarks: Food Balance: 1,045,000.00,",
    spentAt,
  );
  cloud = { ...purchase.data, updatedAt: spentAt.toISOString() };
  // A document saved by an older client can have a stale reconciled cycle amount.
  cloud.revenue.entries[0]!.amount -= 150_000;
  await page.clock.setSystemTime(spentAt);
  await page.evaluate(async () => {
    const path = "/src/lib/sync-registry.ts";
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["spend/data.json"]);
  });
  await expect(
    hero.getByText("₮55,000 -г үрсэн", { exact: true }),
  ).toBeVisible();
  await expect(
    hero.getByText("Төсвийн 5%-ийг ашигласан", { exact: true }),
  ).toBeVisible();
  await expect(hero.locator(".v2-balance-value")).toHaveText("₮1,045,000");
  const daily = page.locator(".overview-metric").filter({ hasText: "Өнөөдрийн хязгаар" });
  await expect(daily.locator("strong")).toHaveText("₮58,056");
  await daily.hover();
  await expect(daily.getByRole("tooltip")).toContainText("Банкны SMS · ₮1,045,000 ÷ 18 хоног");
  await expect(page.getByText("Үлдсэн тэнцвэр", { exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(savedWrites);
  expect(errors).toEqual([]);
});
