import { createHash } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import { createDefaultSettings, type PlannerSettings } from "../src/modules/savings/lib/defaults";
import { createDefaultAppData, type AppData } from "../src/modules/spend/types";
import type { SavingsRecommendationInput } from "../src/modules/savings/lib/cycle-plan";

test.use({ timezoneId: "Asia/Ulaanbaatar", hasTouch: true });

async function savingsFixture(
  context: BrowserContext,
  taxRate = 10,
  recommendations: SavingsRecommendationInput[] = [],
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
  let spend = createDefaultAppData();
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
      result = { ok: true, recommendation: { ...data.plan, livingCosts: 1_100_000, extraCommitments: 0,
        summary: "Make progress on the GPU this cycle.", allocations: data.plan.accounts.map(account => ({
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
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    });
  });
  return () => cloud.settings;
}

test("save the current cycle to the cloud and a future salary plan in the browser", async ({ page, context }) => {
  const requests: SavingsRecommendationInput[] = [];
  const cloud = await savingsFixture(context, 10, requests);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.install({ time: new Date("2026-11-01T04:00:00Z") });
  await page.goto("/savings");
  await expect(page.getByRole("heading", { name: "Savings", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Savings", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "AI Savings", exact: true }).click();
  await expect(page).toHaveURL(/\/ai\/savings$/);
  await page.getByRole("link", { name: "Open Savings", exact: true }).click();
  await expect(page).toHaveURL(/\/savings$/);
  await expect(page.getByText("Saved to your cloud account")).toBeVisible();
  await expect(page.getByText("Compound savings · Deadline at age 60 · 2058-11-23")).toBeVisible();
  await page.getByRole("link", { name: "Open retirement planner" }).click();
  await expect(page.getByText("32 years and 22 days", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to savings accounts", exact: true }).click();
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("dialog");
  await account.getByLabel("Account name").fill("New GPU");
  await account.getByLabel("Target amount").fill("900000");
  await account.getByLabel("Already saved").fill("100000");
  await account.getByLabel("Bank account number (optional)").fill("05034123456");
  await account.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("progressbar", { name: "New GPU progress" })).toHaveAttribute("aria-valuenow", "11");
  await expect.poll(() => cloud().goals.accounts[0]?.name).toBe("New GPU");
  await page.getByRole("button", { name: "Add account" }).click();
  await account.getByLabel("Account name").fill("PlayStation");
  await account.getByRole("button", { name: "Save account" }).click();
  await expect.poll(() => cloud().goals.accounts.find(row => row.name === "PlayStation")?.targetAmount).toBeNull();

  await page.goto("/spend/settings");
  await page.getByLabel("Current balance (MNT)").fill("2000000");
  await page.getByLabel("Take-home income").fill("1600000");
  await page.getByRole("button", { name: "Save current balance" }).click();
  const cycle = page.getByRole("dialog");
  await cycle.getByRole("button", { name: "No", exact: true }).click();
  await cycle.getByRole("button", { name: "Yes", exact: true }).click();
  await page.getByRole("link", { name: "Plan this cycle’s savings" }).click();
  await expect(page).toHaveURL(/\/ai\/savings$/);
  const current = page.locator('[data-slot="card"]').filter({
    has: page.getByRole("heading", { name: "Plan this cycle" }),
  });
  await expect(current.getByRole("spinbutton")).toHaveCount(0);
  await expect(current.getByRole("button")).toHaveCount(1);
  await current.locator('[data-slot="card-header"]').getByRole("button", { name: "Get AI recommendation" }).click();
  await expect(page.getByRole("heading", { name: "200,000 ₮ in suggested transfers" })).toBeVisible();
  const retirementDeadline = "Deadline at age 60 · 2058-11-23 · 32 years and 22 days remaining";
  await expect(current.getByText(retirementDeadline)).toBeVisible();
  await expect(current.getByText("Projected at age 60 with this transfer", { exact: false })).toBeVisible();
  await expect(current.getByRole("listitem").filter({ hasText: "Retirement" }).getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "PlayStation" })).toContainText("0 ₮");
  expect(requests[0].plan).toMatchObject({ income: 1_600_000, availableCash: 2_000_000 });
  expect(requests[0].plan.accounts.map((account) => account.name)).toEqual(["Retirement", "New GPU", "PlayStation"]);
  expect(requests[0].retirementProjection?.transferDate).toBe("2026-11-01");
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect.poll(() => cloud().goals.plans[0]?.allocations.find(row => row.amount > 0)?.amount).toBe(200_000);
  const retirementImpact = cloud().goals.plans[0].retirementImpact!;
  expect(retirementImpact.balanceWithoutTransfer).toBe(requests[0].retirementProjection?.balanceWithoutTransfer);
  expect(retirementImpact.balanceWithTransfer - retirementImpact.balanceWithoutTransfer).toBeGreaterThan(200_000);
  expect(cloud().goals.transactions).toHaveLength(0);
  expect(cloud().balance).toBe(1_300_000);

  const cloudBeforeForecast = structuredClone(cloud());
  await page.setViewportSize({ width: 390, height: 844 });
  const future = page.getByRole("region", { name: "Future salary plan" });
  const futureAction = future.locator('[data-slot="card-header"]').getByRole("button", { name: "Plan with a future salary" });
  await futureAction.tap();
  const forecast = page.getByRole("dialog", { name: "Plan with a future salary" });
  await expect(forecast.getByRole("spinbutton")).toHaveCount(1);
  await forecast.getByLabel("Expected take-home salary (MNT)").fill("3800000");
  await forecast.getByRole("button", { name: "Get future AI recommendation" }).click();
  await expect(forecast.getByRole("heading", { name: "1,100,000 ₮ in suggested transfers" })).toBeVisible();
  await expect(forecast.getByText(retirementDeadline)).toBeVisible();
  await expect(forecast.getByText("Projected at age 60 with this transfer", { exact: false })).toBeVisible();
  expect(requests[1].finances.scenario).toBe("future salary");
  expect(requests[1].retirementProjection?.transferDate).toBe(requests[1].plan.startDate);
  expect(requests[1].plan).toMatchObject({ income: 3_800_000, availableCash: 3_800_000 });
  expect(requests[1].plan.accounts.every(account => !("accountNumber" in account))).toBe(true);
  await forecast.getByRole("button", { name: "Save in this browser" }).click();
  await expect(forecast).toBeHidden();

  await expect(future).toContainText("Saved in this browser");
  await expect(future).toContainText("3,800,000 ₮");
  const gpu = future.getByRole("listitem").filter({ hasText: "New GPU" });
  await expect(gpu).toContainText("700,000 ₮");
  await expect(gpu).toContainText("05034123456");
  await expect(future.getByRole("listitem").filter({ hasText: "Retirement" })).toContainText("5000123456");
  await expect(future.getByRole("listitem").filter({ hasText: "PlayStation" }).getByRole("button")).toHaveCount(0);
  await gpu.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByText("Account number copied to clipboard", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("05034123456");

  await page.reload();
  await expect(future.getByText(retirementDeadline)).toBeVisible();
  await expect(future.getByText("Projected at age 60 with this transfer", { exact: false })).toBeVisible();
  await expect(gpu).toContainText("05034123456");
  expect(requests).toHaveLength(2);
  await futureAction.press("Enter");
  await expect(forecast.getByLabel("Expected take-home salary (MNT)")).toHaveValue("3800000");
  await forecast.getByRole("button", { name: "Close" }).click();
  expect(cloud()).toEqual(cloudBeforeForecast);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const savedCycle = page.locator('[data-slot="card"]').filter({
    has: page.getByRole("heading", { name: "200,000 ₮ planned" }),
  });
  await expect(savedCycle.getByText(retirementDeadline)).toBeVisible();
  const retirement = savedCycle.getByRole("listitem").filter({ hasText: "Retirement" });
  const savedGoal = savedCycle.getByRole("listitem").filter({ hasText: "New GPU" });
  await expect(retirement).toContainText("5000123456");
  await expect(savedGoal).toContainText("05034123456");
  await expect(savedCycle.getByRole("listitem").filter({ hasText: "PlayStation" }).getByRole("button")).toHaveCount(0);
  await retirement.getByRole("button", { name: "Copy", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("5000123456");
  await page.getByRole("button", { name: "Use light theme" }).tap();
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  await savedGoal.getByRole("button", { name: "Copy", exact: true }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("05034123456");
  await expect(future.getByText("Saved in this browser", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Plan this cycle", exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 844 });
  const cycleAction = savedCycle.locator('[data-slot="card-header"]').getByRole("button", { name: "Get AI recommendation" });
  for (const action of [cycleAction, futureAction]) {
    await expect(action).toHaveText("");
    await expect(action).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(await action.evaluate((button) => (
      button.getBoundingClientRect().right === button.parentElement?.getBoundingClientRect().right
    ))).toBe(true);
  }
  await cycleAction.tap();
  await expect(savedCycle.getByRole("heading", { name: "200,000 ₮ in suggested transfers" })).toBeVisible();
  await page.getByRole("link", { name: "Open Savings", exact: true }).click();
  await page.locator('[data-slot="card"]').filter({ has: page.getByText("New GPU", { exact: true }) })
    .getByRole("button", { name: "Record deposit" }).click();
  await page.getByRole("dialog").getByLabel("Amount").fill("175000");
  await page.getByRole("button", { name: "Record transfer" }).click();
  await expect(page.getByRole("progressbar", { name: "New GPU progress" })).toHaveAttribute("aria-valuenow", "31");
  await expect.poll(() => cloud().goals.transactions[0]?.amount).toBe(175_000);
  await page.goto("/savings/plan");
  await expect(page).toHaveURL(/\/ai\/savings$/);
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
    const reminder = page.getByRole("region", { name: "Savings reminders" });
    await reminder.getByRole("combobox", { name: "Interest amount basis for October 2026" }).selectOption(scenario.basis);
    await reminder.getByRole("spinbutton").fill(scenario.amount);
    await expect(reminder.locator(".v2-interest-preview")).toContainText("Add to Savings:");
    if (scenario.basis === "gross") {
      await expect(reminder.locator(".v2-interest-preview")).toContainText(`${scenario.taxRate}% tax:`);
    } else {
      await expect(reminder.locator(".v2-interest-preview")).toContainText("Tax already deducted");
    }
    const preview = await reminder.locator(".v2-interest-preview strong").innerText();
    await reminder.getByRole("button", { name: "Confirm and apply to Savings" }).click();
    await expect(reminder).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Interest recorded in Savings:" })).toContainText(preview);
    await expect.poll(() => cloud().depositHistory.length).toBe(1);
    expect(cloud().depositHistory[0].amount).toBe(scenario.net);
    expect(cloud().balance).toBe(1_300_000 + scenario.net);
    expect(cloud().totalInterestEarned).toBe(scenario.net);
    // Restore the saved document without a cache, as on another device.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Savings", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Savings reminders" })).toHaveCount(0);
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
    const reminder = page.getByRole("region", { name: "Savings reminders" });
    const basis = reminder.getByRole("combobox", { name: "Interest amount basis for October 2026" });
    const amount = reminder.getByRole("spinbutton");
    await expect(basis).toHaveValue("gross");
    await amount.fill("18626.37");
    await basis.selectOption("net");
    await amount.fill("16763.73");
    await basis.selectOption("gross");
    await expect(amount).toHaveValue("18626.37");
    await expect(amount).toHaveAccessibleName("Interest before tax for October 2026");
    await basis.selectOption("net");
    await expect(amount).toHaveValue("16763.73");
    await expect(amount).toHaveAccessibleName("Interest after tax for October 2026");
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
  const reminder = page.getByRole("region", { name: "Savings reminders" });
  await reminder.getByRole("combobox").selectOption("gross");
  await reminder.getByRole("spinbutton").fill("18626.37");
  await reminder.screenshot({ path: "/tmp/life-reminder-before-tax-mobile.png" });
});
