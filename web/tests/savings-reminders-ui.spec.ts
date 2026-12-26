import { createHash } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import { createDefaultSettings, type PlannerSettings } from "../src/modules/savings/lib/defaults";
import { EMERGENCY_FUND_ACCOUNT_ID } from "../src/modules/savings/lib/goals";
import { applyNewBalance } from "../src/modules/spend/lib/archive";
import { createDefaultAppData, type AppData } from "../src/modules/spend/types";
import type { SavingsRecommendationInput } from "../src/modules/savings/lib/cycle-plan";

test.use({ timezoneId: "Asia/Ulaanbaatar", hasTouch: true });

async function savingsFixture(
  context: BrowserContext,
  taxRate = 10,
  recommendations: SavingsRecommendationInput[] = [],
  initialSpend = createDefaultAppData(),
) {
  await context.addCookies([{
    name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true,
  }]);
  let cloud: { updatedAt: string; settings: PlannerSettings } = {
    updatedAt: "2026-11-01T04:00:00.000Z",
    settings: {
      ...createDefaultSettings(), reminderStartMonth: "2026-10", taxRate,
      targetRetirementAge: 55,
      accountNumber: "5000123456",
      accrualOpeningBalance: { amount: 1_300_000, effectiveDate: "2026-10-01" },
    },
  };
  let spend = initialSpend;
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) : null;
    const service = { configured: true, connected: true };
    let result: unknown;
    if (name.includes("getStorageStatus")) result = { blob: service, supabase: service, coordinator: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: cloud };
    else if (name.includes("savePlannerStateToBlob")) {
      const data = request.data as PlannerSettings | { settings: PlannerSettings };
      cloud = {
        updatedAt: "2026-11-01T04:00:01.000Z",
        settings: structuredClone("settings" in data ? data.settings : data),
      };
      result = { ok: true, updatedAt: cloud.updatedAt };
    } else if (name.includes("loadJsonBlob")) result = {
      ok: true, envelope: request?.data.pathname === "spend/data.json" && spend.revenue.entries.length > 0
        ? { data: spend, updatedAt: spend.updatedAt } : null,
    };
    else if (name.includes("saveJsonBlob") && request?.data.pathname === "spend/data.json") {
      spend = request.data.value as AppData;
      result = { ok: true, updatedAt: spend.updatedAt, value: spend };
    } else if (name.includes("requestSavingsRecommendation")) {
      const data = request.data as SavingsRecommendationInput;
      recommendations.push(data);
      const future = data.finances.scenario === "future salary";
      const summary = "Make progress on the GPU this cycle.";
      result = { ok: true, recommendation: { ...data.plan, livingCosts: 1_100_000, extraCommitments: 0,
        summary: data.finances.unpaidLoans.length
          ? `Зээлийн сануулга. Хамгийн ойрын төлбөр 100,000 ₮ (2026-11-10).\n\n${summary}` : summary,
        allocations: data.plan.accounts.map(account => ({
        accountId: account.id,
        amount: account.id === "retirement" ? (future ? 400_000 : 200_000) : account.name === "New GPU" && future ? 700_000 : 0,
        reason: account.id === "retirement" ? "Give this deposit time to compound while leaving room for expenses." : "Your next purchase goal.",
      })) } };
    }
    else if (name.includes("/subscriptions/lib/fx.functions")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else { await route.continue(); return; }
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult(result),
    });
  });
  return () => cloud.settings;
}

test("show the unpaid loan reminder only for the cycle containing its due date", async ({ page, context }) => {
  const spend = applyNewBalance(createDefaultAppData(), {
    amount: 2_000_000, income: 1_600_000, endDate: "2026-11-22", saveThisMonth: false,
    now: new Date(2026, 10, 1, 12), loan: { amount: 100_000, dueDate: "2026-11-10" },
  });
  const requests: SavingsRecommendationInput[] = [];
  await savingsFixture(context, 10, requests, spend);
  await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ai/savings");
  await page.getByRole("button", { name: "AI-ийн зөвлөмжийг аваарай" }).tap();

  const recommendation = page.locator('[aria-live="polite"]').filter({ hasText: "Зээлийн сануулга" });
  async function checkReminder(panel: typeof recommendation, amount: string) {
    const reminder = panel.getByText(/Зээлийн сануулга.*100,000 ₮ \(2026-11-10\)/);
    const transfer = panel.getByRole("heading", { name: `${amount} ₮ санал болгосон шилжүүлэлтээр` });
    await expect(reminder).toBeVisible();
    await expect(transfer).toBeVisible();
    expect((await reminder.boundingBox())!.y).toBeLessThan((await transfer.boundingBox())!.y);
  }
  await checkReminder(recommendation, "200,000");

  await page.getByRole("button", { name: "Ирээдүйн цалинтай төлөвлөгөө" }).tap();
  const future = page.getByRole("dialog");
  await future.getByRole("spinbutton").fill("3800000");
  await future.getByRole("button", { name: "Ирээдүйн AI зөвлөмжийг авна уу" }).tap();
  await expect(future.getByRole("heading", { name: "400,000 ₮ санал болгосон шилжүүлэлтээр" })).toBeVisible();
  await expect(future.getByText(/Зээлийн сануулга/)).toHaveCount(0);
  expect(requests.map(({ finances }) => finances.loanCommitments)).toEqual([100_000, 0]);
  expect(requests[1].finances.unpaidLoans).toEqual([]);
});

test("only regular savings can be deleted, with confirmation and persistence", async ({ page, context }) => {
  const cloud = await savingsFixture(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/savings");
  await expect(page.getByText("1,300,000.00 ₮", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Таны үүлдрийн дансанд хадгалагдсан")).toHaveCount(0);

  const deleteButtons = page.getByRole("button", { name: /Хадгаламж устгах/ });
  await expect(deleteButtons).toHaveCount(0);
  const addSavings = page.getByRole("button", { name: "Хадгаламж нэмэх" });
  await addSavings.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Хадгаламжийн нэр").fill("Test goal");
  await dialog.getByRole("button", { name: "Данс хадгалах" }).click();
  await page.getByRole("button", { name: "Орлого бүртгэл", exact: true }).click();
  await expect(dialog.getByText(/Банканд хийсэн гүйлгээг бүртгэхэд/)).toHaveCount(0);
  await dialog.getByLabel("Дүн (₮)").fill("20000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).click();
  await expect.poll(() => cloud().goals.transactions.length).toBe(1);
  const goalId = cloud().goals.transactions[0].accountId;

  await expect(deleteButtons).toHaveCount(1);
  await deleteButtons.click();
  await expect(dialog.getByText(/Test goal/)).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Цуцлах" });
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(deleteButtons).toBeFocused();
  await expect(deleteButtons).toBeVisible();

  await deleteButtons.click();
  await dialog.getByRole("button", { name: "Устгах", exact: true }).click();
  await expect(addSavings).toBeFocused();
  await expect.poll(() => cloud().goals.deletedAccountIds).toEqual([goalId]);
  expect(cloud().goals.accounts.map(({ id }) => id)).toEqual([EMERGENCY_FUND_ACCOUNT_ID]);
  expect(cloud().goals.transactions).toEqual([]);

  await page.reload();
  await expect(page.getByText("1,300,000.00 ₮", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Test goal")).toHaveCount(0);
  await expect(deleteButtons).toHaveCount(0);
  await page.getByRole("link", { name: "Сангаа нээх" }).click();
  await page.getByRole("button", { name: "Сангийн тохиргоо" }).click();
  await expect(dialog.getByRole("heading", { name: "Сангийн тохиргоо" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /устгах/i })).toHaveCount(0);
});

test("savings goal importance can be set and edited on the 1–10 scale", async ({ page, context }) => {
  const cloud = await savingsFixture(context);
  await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
  await page.goto("/savings");
  await expect(page.getByText("1,300,000.00 ₮", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Хадгаламж нэмэх" }).click();
  const dialog = page.getByRole("dialog");
  const priority = dialog.getByRole("combobox", { name: "Ач холбогдол (1–10)" });
  await dialog.getByLabel("Хадгаламжийн нэр").fill("New GPU");
  await dialog.getByLabel("Зорилтот дүн (₮, заавал биш)").fill("100000");
  await expect(priority).toHaveText("5");
  await priority.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(10);
  await page.getByRole("option", { name: "8", exact: true }).click();
  await dialog.getByRole("button", { name: "Данс хадгалах" }).click();
  await expect(page.getByText("Ач холбогдол 8/10 · яваандаа")).toBeVisible();
  await expect.poll(() => cloud().goals.accounts.find(({ name }) => name === "New GPU")?.priority).toBe(8);
  await expect(page.getByText("Зорилго 100,000.00 ₮")).toBeVisible();

  await page.getByRole("button", { name: "Орлого бүртгэл", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Орлого бүртгэл · New GPU" })).toBeVisible();
  await dialog.getByLabel("Дүн (₮)").fill("20000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).click();
  await expect.poll(() => cloud().goals.transactions[0]?.amount).toBe(20_000);

  await page.getByRole("button", { name: "Зарлага", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Зарлага бүртгэх · New GPU" })).toBeVisible();
  await dialog.getByLabel("Дүн (₮)").fill("5000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).click();
  await expect(page.getByText("Зорилгод хүрэхэд 85,000.00 ₮ дутуу")).toBeVisible();
  await expect.poll(() => cloud().goals.transactions[1]?.amount).toBe(-5_000);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих" }).tap();
  await page.getByRole("button", { name: "Засах New GPU" }).tap();
  await expect(priority).toHaveText("8");
  await priority.tap();
  await page.getByRole("option", { name: "10 · Хамгийн чухал" }).tap();
  await dialog.getByRole("button", { name: "Данс хадгалах" }).tap();
  await expect.poll(() => cloud().goals.accounts.find(({ name }) => name === "New GPU")?.priority).toBe(10);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText(/Ач холбогдол 10\/10/)).toBeVisible();
  await expect(page.getByText(/Ач холбогдол \d+\/10/)).toHaveCount(1);
});

test("manage the built-in emergency fund and reload its saved balance", async ({ page, context }) => {
  const cloud = await savingsFixture(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/savings");
  await page.getByRole("link", { name: "Сангаа нээх" }).press("Enter");
  await expect(page).toHaveURL(/\/savings\/emergency-fund$/);
  await page.getByRole("button", { name: "Сангийн тохиргоо" }).tap();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Архивлах" })).toHaveCount(0);
  await dialog.getByLabel("Зорилтот дүн (₮, заавал биш)").fill("100000");
  await dialog.getByRole("button", { name: "Данс хадгалах" }).tap();
  await expect.poll(() => cloud().goals.accounts.find(({ id }) => id === EMERGENCY_FUND_ACCOUNT_ID)?.targetAmount).toBe(100_000);

  await page.getByRole("button", { name: "Орлого бүртгэл", exact: true }).tap();
  await dialog.getByLabel("Дүн (₮)").fill("25000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).tap();
  await page.getByRole("button", { name: "Зарлага", exact: true }).tap();
  await dialog.getByLabel("Дүн (₮)").fill("26000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).tap();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Дүн (₮)").fill("5000");
  await dialog.getByRole("button", { name: "Гүйлгээ бүртгэх" }).tap();
  await expect.poll(() => cloud().goals.transactions.map(({ accountId, amount }) => [accountId, amount]))
    .toEqual([[EMERGENCY_FUND_ACCOUNT_ID, 25_000], [EMERGENCY_FUND_ACCOUNT_ID, -5_000]]);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText("20,000.00 ₮", { exact: true })).toBeVisible();
  await expect(page.getByText(/80,000.00 ₮ дутуу/)).toBeVisible();
  await page.getByRole("link", { name: "Хадгаламжийн дансанд буцах" }).click();
  await expect(page.getByText("1,320,000.00 ₮", { exact: true })).toBeVisible();
  await expect(page.getByText("Сангийн гүйлгээ")).toHaveCount(0);
});

test("save the current cycle to the cloud and a future salary plan in the browser", async ({ page, context }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const requests: SavingsRecommendationInput[] = [];
  const cloud = await savingsFixture(context, 10, requests);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
  await page.goto("/savings");
  await expect(page.getByRole("heading", { name: "Хадгаламж", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Хадгаламж", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "AI хэмнэлт", exact: true }).click();
  await expect(page).toHaveURL(/\/ai\/savings$/);
  await page.getByRole("link", { name: "Хадгаламж руу очих", exact: true }).click();
  await expect(page).toHaveURL(/\/savings$/);
  await expect(page.getByText("1,300,000.00 ₮", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Хамтарсан хэмнэлт · Насандаа эцсийн хугацаа 60 · 2058-11-23")).toBeVisible();
  await page.getByRole("link", { name: "Нээлттэй тэтгэврийн төлөвлөх систем" }).click();
  await expect(page.getByText("32 жил 22 хоног", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Хадгаламжийн дансанд буцах", exact: true }).click();
  await page.getByRole("button", { name: "Хадгаламж нэмэх" }).click();
  const account = page.getByRole("dialog");
  await account.getByLabel("Хадгаламжийн нэр").fill("New GPU");
  await account.getByLabel("Зорилтот дүн (₮, заавал биш)").fill("900000");
  await account.getByLabel("Өмнө нь хадгалсан (MNT)").fill("100000");
  await account.getByLabel("Банкны дансны дугаар (зөвхөн сонголттой)").fill("05034123456");
  await account.getByRole("button", { name: "Данс хадгалах" }).click();
  await expect(page.getByRole("progressbar", { name: "New GPU зорилгын ахиц" })).toHaveAttribute("aria-valuenow", "11");
  await expect.poll(() => cloud().goals.accounts.some(({ name }) => name === "New GPU")).toBe(true);
  await page.getByRole("button", { name: "Хадгаламж нэмэх" }).click();
  await account.getByLabel("Хадгаламжийн нэр").fill("PlayStation");
  await account.getByRole("button", { name: "Данс хадгалах" }).click();
  await expect.poll(() => cloud().goals.accounts.find(row => row.name === "PlayStation")?.targetAmount).toBeNull();

  await page.goto("/spend/settings");
  await page.getByLabel("Өнөөгийн тэнцвэр (MNT)").fill("2000000");
  await page.getByLabel("Гэртээ авчрах орлого (MNT, сонголтгүй)").fill("1600000");
  await page.getByRole("button", { name: "Одоогийн үлдэгдэл хадгалах" }).click();
  const cycle = page.getByRole("dialog");
  await expect(cycle.getByRole("heading", { name: "Шинэ мөчлөг эхлүүлэх" })).toBeVisible();
  await cycle.getByRole("button", { name: "Эхлүүлэх", exact: true }).click();
  await page.getByRole("link", { name: "Энэ мөчлөгийн хэмнэлтийг төлөвлө" }).click();
  await expect(page).toHaveURL(/\/ai\/savings$/);
  const current = page.locator('[data-slot="card"]').filter({
    has: page.getByRole("heading", { name: "Энэ мөчлөгийг төлөвлө" }),
  });
  await expect(current.getByRole("spinbutton")).toHaveCount(0);
  await expect(current.getByRole("button")).toHaveCount(1);
  await current.locator('[data-slot="card-header"]').getByRole("button", { name: "AI-ийн зөвлөмжийг аваарай" }).click();
  await expect(page.getByRole("heading", { name: "200,000 ₮ санал болгосон шилжүүлэлтээр" })).toBeVisible();
  const retirementDeadline = "Насандаа эцсийн хугацаа 60 · 2058-11-23 · 32 жил 22 хоног үлдсэн";
  await expect(current.getByText(retirementDeadline)).toBeVisible();
  await expect(current.getByText("Насанд тооцоолсон 60 энэ шилжүүлэлтээр", { exact: false })).toBeVisible();
  const previewCopy = current.getByRole("button", { name: "Retirement — Дансны дугаар хуулах" });
  await expect(previewCopy).toBeVisible();
  await expect(previewCopy).toHaveText("");
  await expect(previewCopy.locator("svg")).toBeVisible();
  await expect(current).not.toContainText(/5000123456|05034123456/);
  await expect(page.getByRole("listitem").filter({ hasText: "PlayStation" })).toContainText("0 ₮");
  expect(requests[0].plan).toMatchObject({ income: 1_600_000, availableCash: 2_000_000 });
  expect(requests[0].plan.accounts.map((account) => account.name)).toEqual(["Retirement", "Гэнэтийн зардлын сан", "New GPU", "PlayStation"]);
  expect(requests[0].retirementProjection?.transferDate).toBe("2026-11-01");
  await page.getByRole("button", { name: "Зорилго хадгалах" }).click();
  await expect.poll(() => cloud().goals.plans[0]?.allocations.find(row => row.amount > 0)?.amount).toBe(200_000);
  const retirementImpact = cloud().goals.plans[0].retirementImpact!;
  expect(retirementImpact.balanceWithoutTransfer).toBe(requests[0].retirementProjection?.balanceWithoutTransfer);
  expect(retirementImpact.balanceWithTransfer - retirementImpact.balanceWithoutTransfer).toBeGreaterThan(200_000);
  expect(cloud().goals.transactions).toHaveLength(0);
  expect(cloud().balance).toBe(1_300_000);

  const cloudBeforeForecast = structuredClone(cloud());
  await page.setViewportSize({ width: 390, height: 844 });
  const future = page.getByRole("region", { name: "Ирээдүйн цалингийн төлөвлөгөө" });
  const futureAction = future.locator('[data-slot="card-header"]').getByRole("button", { name: "Ирээдүйн цалинтай төлөвлөгөө" });
  await futureAction.tap();
  const forecast = page.getByRole("dialog", { name: "Ирээдүйн цалинтай төлөвлөгөө" });
  await expect(forecast.getByRole("spinbutton")).toHaveCount(1);
  await forecast.getByLabel("Гэртээ авчрах цалин (MNT)").fill("3800000");
  await forecast.getByRole("button", { name: "Ирээдүйн AI зөвлөмжийг авна уу" }).click();
  await expect(forecast.getByRole("heading", { name: "1,100,000 ₮ санал болгосон шилжүүлэлтээр" })).toBeVisible();
  await expect(forecast.getByText(retirementDeadline)).toBeVisible();
  await expect(forecast).not.toContainText(/5000123456|05034123456/);
  await expect(forecast.getByText("Насанд тооцоолсон 60 энэ шилжүүлэлтээр", { exact: false })).toBeVisible();
  expect(requests[1].finances.scenario).toBe("future salary");
  expect(requests[1].retirementProjection?.transferDate).toBe(requests[1].plan.startDate);
  expect(requests[1].plan).toMatchObject({ income: 3_800_000, availableCash: 3_800_000 });
  expect(requests[1].plan.accounts.every(account => !("accountNumber" in account))).toBe(true);
  await forecast.getByRole("button", { name: "Энэ хөтөчд хадгалах" }).click();
  await expect(forecast).toBeHidden();

  await expect(future).toContainText("Энэ хөтөчд хадгалагдсан");
  await expect(future).toContainText("3,800,000 ₮");
  const gpu = future.getByRole("listitem").filter({ hasText: "New GPU" });
  await expect(gpu).toContainText("700,000 ₮");
  await expect(future).not.toContainText(/5000123456|05034123456/);
  await expect(future.getByRole("listitem").filter({ hasText: "PlayStation" }).getByRole("button")).toHaveCount(0);
  const gpuCopy = gpu.getByRole("button", { name: "New GPU — Дансны дугаар хуулах" });
  await gpuCopy.click();
  await expect(page.getByText("Хадгаламж товчоонд хуулбарласан дансны дугаар", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("05034123456");

  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await gpuCopy.click();
  await expect(page.getByText("Дансны дугаарыг хуулж чадсангүй. Дахин оролдоно уу.")).toBeVisible();
  await expect(gpu).not.toContainText("05034123456");

  await page.reload();
  await expect(future.getByText(retirementDeadline)).toBeVisible();
  await expect(future.getByText("Насанд тооцоолсон 60 энэ шилжүүлэлтээр", { exact: false })).toBeVisible();
  await expect(gpuCopy).toBeVisible();
  await expect(gpu).not.toContainText("05034123456");
  expect(requests).toHaveLength(2);
  await futureAction.press("Enter");
  await expect(forecast.getByLabel("Гэртээ авчрах цалин (MNT)")).toHaveValue("3800000");
  await forecast.getByRole("button", { name: "Хаах" }).click();
  expect(cloud()).toEqual(cloudBeforeForecast);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const savedCycle = page.locator('[data-slot="card"]').filter({
    has: page.getByRole("heading", { name: "200,000 ₮ төлөвлөсөн" }),
  });
  await expect(savedCycle.getByText(retirementDeadline)).toBeVisible();
  const retirement = savedCycle.getByRole("listitem").filter({ hasText: "Retirement" });
  const savedGoal = savedCycle.getByRole("listitem").filter({ hasText: "New GPU" });
  await expect(savedCycle).not.toContainText(/5000123456|05034123456/);
  await expect(savedCycle.getByRole("listitem").filter({ hasText: "PlayStation" }).getByRole("button")).toHaveCount(0);
  const copyRetirement = retirement.getByRole("button", { name: "Retirement — Дансны дугаар хуулах" });
  await copyRetirement.press("Enter");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("5000123456");
  await page.getByRole("button", { name: "Гэрэлтэй горимд шилжих" }).tap();
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  await savedGoal.getByRole("button", { name: "New GPU — Дансны дугаар хуулах" }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("05034123456");
  await expect(future.getByText("Энэ хөтөчд хадгалагдсан", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Энэ мөчлөгийг төлөвлө", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 844 });
  const nameBox = (await retirement.getByText("Retirement", { exact: true }).boundingBox())!;
  const iconBox = (await copyRetirement.boundingBox())!;
  const gap = iconBox.x - (nameBox.x + nameBox.width);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(8);
  expect(iconBox.y + iconBox.height / 2).toBeCloseTo(nameBox.y + nameBox.height / 2, 0);
  const cycleAction = savedCycle.locator('[data-slot="card-header"]').getByRole("button", { name: "AI-ийн зөвлөмжийг аваарай" });
  for (const action of [cycleAction, futureAction]) {
    await expect(action).toHaveText("");
    await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(await action.evaluate((button) => (
      button.getBoundingClientRect().right === button.parentElement?.getBoundingClientRect().right
    ))).toBe(true);
  }
  await cycleAction.tap();
  await expect(savedCycle.getByRole("heading", { name: "200,000 ₮ санал болгосон шилжүүлэлтээр" })).toBeVisible();
  await page.getByRole("link", { name: "Хадгаламж руу очих", exact: true }).click();
  await page.locator('[data-slot="card"]').filter({ has: page.getByText("New GPU", { exact: true }) })
    .getByRole("button", { name: "Орлого бүртгэл" }).click();
  await page.getByRole("dialog").getByLabel("Дүн").fill("175000");
  await page.getByRole("button", { name: "Гүйлгээ бүртгэх" }).click();
  await expect(page.getByRole("progressbar", { name: "New GPU зорилгын ахиц" })).toHaveAttribute("aria-valuenow", "31");
  await expect.poll(() => cloud().goals.transactions[0]?.amount).toBe(175_000);
  await page.goto("/savings/plan");
  await expect(page).toHaveURL(/\/ai\/savings$/);
  expect(pageErrors).toEqual([]);
});

for (const scenario of [
  { basis: "gross", amount: "18626.37", taxRate: 10, net: 16763.73 },
  { basis: "gross", amount: "0.05", taxRate: 10, net: 0.04 },
  { basis: "gross", amount: "0", taxRate: 10, net: 0 },
  { basis: "gross", amount: "200.05", taxRate: 15, net: 170.04 },
  { basis: "net", amount: "16763.73", taxRate: 10, net: 16763.73 },
]) {
  test(`${scenario.basis} interest ${scenario.amount} at ${scenario.taxRate}% saves ${scenario.net} exactly once`, async ({ page, context }) => {
    const cloud = await savingsFixture(context, scenario.taxRate);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
    await page.goto("/savings");
    const reminder = page.getByRole("region", { name: "Санхүүжилтийн сануулга" });
    await reminder.getByRole("combobox", { name: "Хүүгийн дүнгийн төрөл 2026 оны 10-р сар" }).selectOption(scenario.basis);
    await reminder.getByRole("spinbutton").fill(scenario.amount);
    await expect(reminder.locator(".v2-interest-preview")).toContainText("Хадгаламжид нэмэх:");
    if (scenario.basis === "gross") {
      await expect(reminder.locator(".v2-interest-preview")).toContainText(`${scenario.taxRate}% татвар:`);
    } else {
      await expect(reminder.locator(".v2-interest-preview")).toContainText("Татварыг аль хэдийн хассан");
    }
    const preview = await reminder.locator(".v2-interest-preview strong").innerText();
    await reminder.getByRole("button", { name: "Бүртгэлд баталгаажуулж хэрэглэх" }).click();
    await expect(reminder).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Хадгаламжид бүртгэгдсэн хүү:" })).toContainText(preview);
    await expect.poll(() => cloud().depositHistory.length).toBe(1);
    expect(cloud().depositHistory[0].amount).toBe(scenario.net);
    expect(cloud().balance).toBe(1_300_000 + scenario.net);
    expect(cloud().totalInterestEarned).toBe(scenario.net);
    // Restore the saved document without a cache, as on another device.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Хадгаламж", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Санхүүжилтийн сануулга" })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("mnt-planner-v1")!).balance))
      .toBe(1_300_000 + scenario.net);
    expect(cloud().depositHistory).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test("interest modes preserve drafts and keep the amount visible on every reminder page", async ({ page, context }) => {
  await savingsFixture(context);
  await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
  for (const path of ["/", "/spend", "/spend/transactions", "/savings"]) {
    await page.goto(path);
    const reminder = page.getByRole("region", { name: "Санхүүжилтийн сануулга" });
    const basis = reminder.getByRole("combobox", { name: "Хүүгийн дүнгийн төрөл 2026 оны 10-р сар" });
    const amount = reminder.getByRole("spinbutton");
    await expect(basis).toHaveValue("gross");
    await amount.fill("18626.37");
    await basis.selectOption("net");
    await amount.fill("16763.73");
    await basis.selectOption("gross");
    await expect(amount).toHaveValue("18626.37");
    await expect(amount).toHaveAccessibleName("Хүүгийн дүн (татварын өмнө) 2026 оны 10-р сар");
    await basis.selectOption("net");
    await expect(amount).toHaveValue("16763.73");
    await expect(amount).toHaveAccessibleName("Хүүгийн дүн (татварын дараа) 2026 оны 10-р сар");
    for (const theme of ["dark", "light"]) {
      await page.evaluate(theme => {
        document.documentElement.classList.toggle("light", theme === "light");
        document.documentElement.classList.toggle("dark", theme === "dark");
      }, theme);
      for (const width of [320, 390, 768, 1522]) {
        await page.setViewportSize({ width, height: 1000 });
        await amount.fill("1234567.89");
        const layout = await reminder.evaluate(region => {
          const input = region.querySelector<HTMLInputElement>('input[type="number"]')!;
          const style = getComputedStyle(input);
          const measure = document.createElement("canvas").getContext("2d")!;
          measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return {
            overflow: region.scrollWidth - region.clientWidth,
            available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20,
            textWidth: measure.measureText(input.value).width,
            controls: [...region.querySelectorAll("input, select, button")].map(control => {
              const rect = control.getBoundingClientRect();
              return { left: rect.left, right: rect.right };
            }),
          };
        });
        expect(layout.overflow).toBeLessThanOrEqual(1);
        expect(layout.available).toBeGreaterThan(layout.textWidth);
        for (const control of layout.controls) {
          expect(control.left).toBeGreaterThanOrEqual(0);
          expect(control.right).toBeLessThanOrEqual(width);
        }
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  const reminder = page.getByRole("region", { name: "Санхүүжилтийн сануулга" });
  await reminder.getByRole("combobox").selectOption("gross");
  await reminder.getByRole("spinbutton").fill("18626.37");
  await reminder.screenshot({ path: "/tmp/life-reminder-before-tax-mobile.png" });
});
