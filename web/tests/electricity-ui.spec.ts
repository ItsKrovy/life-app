import { createHash } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import { applyElectricityBalance } from "../src/modules/subscriptions/lib/electricity";
import { normalizeSubscriptionsData, type SubscriptionsData } from "../src/modules/subscriptions/lib/types";
import { createDefaultAppData, type AppData } from "../src/modules/spend/types";

test.use({ hasTouch: true });

async function billsFixture(
  context: BrowserContext, page: Page, bills: SubscriptionsData["bills"], spend?: AppData,
) {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud = normalizeSubscriptionsData({ updatedAt: "2026-10-01T00:00:00Z", bills });
  let writes = 0;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const input = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: SubscriptionsData | AppData } } : null;
    let result: unknown;
    if (name.includes("getRealtimeConfig")) result = { enabled: false };
    else if (name.includes("getBillRates")) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null };
    else if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob") && input?.data.pathname === "spend/data.json" && spend)
      result = { ok: true, envelope: { data: spend, updatedAt: spend.updatedAt } };
    else if (name.includes("saveJsonBlob") && input?.data.pathname === "spend/data.json") {
      spend = input.data.value as AppData;
      result = { ok: true, value: spend, updatedAt: spend.updatedAt };
    } else if (name.includes("loadJsonBlob")) result = { ok: true, envelope: input?.data.pathname === "subscriptions/data.json"
      ? { data: cloud, updatedAt: cloud.updatedAt } : null };
    else if (name.includes("saveJsonBlob") && input?.data.pathname === "subscriptions/data.json") {
      writes++;
      cloud = normalizeSubscriptionsData(input.data.value);
      result = { ok: true, value: cloud, updatedAt: cloud.updatedAt };
    } else { await route.continue(); return; }
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult(result) });
  });
  return { read: () => cloud, spend: () => spend, update: (value: SubscriptionsData) => { cloud = value; }, writes: () => writes };
}

test("link electricity SMS and preserve an arriving balance when saving an open editor", async ({ context, page }) => {
  await page.clock.setFixedTime(new Date("2026-10-16T04:00:00.000Z"));
  const cloud = await billsFixture(context, page, [{
    id: "power", name: "Electricity", amount: 50000, currency: "MNT", category: "Utilities",
    frequency: "monthly", nextDue: "2026-10-25", anchorDay: 25, paused: false, essential: true,
    autopay: true, notes: "",
  }]);
  await page.setViewportSize({ width: 790, height: 900 });
  await page.goto("/subscriptions");
  const row = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Electricity", exact: true }) });
  await expect(row.getByText("Эцсийн хугацаа 9 хоногийн дараа · 10 сарын 25 -нд", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: /Автоматаар бүрхсэн|Төлсөн гэж тэмдэглэх/ })).toHaveCount(0);
  for (const width of [320, 390, 790, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const heading = row.getByRole("heading", { name: "Electricity", exact: true });
    await expect.poll(() => heading.evaluate((element) =>
      element.getBoundingClientRect().height <= Number.parseFloat(getComputedStyle(element).lineHeight) + 1,
    ), { message: `Bill name fits at ${width}px` }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "Засах Electricity", exact: true }).click();
  await page.getByLabel("Цахилгаан эрчим хүчний дансны код (зөвчтэй)").fill("2162264");
  await page.getByRole("button", { name: "Төлбөр хадгалах", exact: true }).click();
  await expect.poll(cloud.writes).toBe(1);
  await expect(page.getByText("Үүлд хадгалагдсан өөрчлөлтүүд", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Awaiting electricity bill · using estimated amount", { exact: true })).toBeVisible();
  expect(cloud.read().bills[0].electricityAccountCode).toBe("2162264");
  await page.getByRole("button", { name: "Засах Electricity", exact: true }).click();
  await expect(page.getByLabel("Банкны SMS-ийн гүйлгээний утга (заавал биш)", { exact: true })).toBeVisible();
  await page.getByLabel("Санамж бичиг (заавал биш)", { exact: true }).fill("Edited while SMS arrives");
  const receivedAt = new Date("2026-10-17T02:00:00Z");
  cloud.update(applyElectricityBalance(cloud.read(), { accountCode: "2162264", balance: 6932 }, receivedAt, receivedAt).data);
  await page.evaluate(async (path) => {
    const { refreshDocuments } = await import(path);
    await refreshDocuments(["subscriptions/data.json"]);
  }, "/src/lib/sync-registry.ts");
  await expect(page.getByText("Outstanding balance from SMS · checked 2026-10-17", { exact: true })).toBeAttached();
  await page.getByRole("button", { name: "Төлбөр хадгалах", exact: true }).click();
  await expect.poll(cloud.writes).toBe(2);
  expect(cloud.read().bills[0].amount).toBe(6932);
  expect(cloud.read().bills[0].notes).toBe("Edited while SMS arrives");
  expect(cloud.read().bills[0].nextDue).toBe("2026-10-25");
  expect(cloud.read().payments).toHaveLength(0);
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the hourly bill row keeps essential editing in the editor and can pause and resume", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  await page.addInitScript(() => localStorage.setItem("life-v2-theme", "light"));
  const cloud = await billsFixture(context, page, [{
    id: "compute", name: "Compute", amount: 5000, currency: "MNT", category: "Utilities",
    frequency: "hourly", nextDue: "2026-12-15", anchorDay: 15, paused: false,
    hourlyCredit: { observedAt: "2026-12-14T14:30:00.000Z", balance: "8.5678", threshold: "1", rate: "3.7839" },
    autopay: false, notes: "",
  }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/subscriptions");
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  const essentialAction = page.getByRole("button", { name: /^Зайлшгүй төлбөр(?: ·|$)/ });
  await expect(essentialAction).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Төлсөн гэж тэмдэглэх" })).toHaveCount(0);
  const edit = page.getByRole("button", { name: "Засах Compute", exact: true });
  const editor = page.getByRole("dialog");
  const essential = editor.getByRole("checkbox", { name: /Зайлшгүй төлбөр/ });
  const save = editor.getByRole("button", { name: "Төлбөр хадгалах", exact: true });
  await edit.tap();
  await expect(editor.getByText(/Дараагийн төлбөрийн хугацаа ·/)).toBeVisible();
  await expect(essential).not.toBeChecked();
  await essential.check();
  await save.click();
  await expect.poll(() => cloud.read().bills[0].essential).toBe(true);
  await page.reload();
  await expect(essentialAction).toHaveCount(0);
  await edit.click();
  await expect(essential).toBeChecked();
  await essential.uncheck();
  await save.click();
  await expect.poll(() => cloud.read().bills[0].essential).toBe(false);
  await page.getByRole("button", { name: "Түр зогсоох Compute", exact: true }).tap();
  await expect.poll(() => cloud.read().bills[0].paused).toBe(true);
  await page.getByRole("combobox", { name: "Шилгээний төлбөр", exact: true }).selectOption("paused");
  await expect(page.getByRole("button", { name: "Төлбөрийн үйлдлүүд · Compute" })).toHaveCount(0);
  await page.getByRole("button", { name: "Дахин эхлүүлэх Compute", exact: true }).click();
  await expect.poll(() => cloud.read().bills[0].paused).toBe(false);
  expect(cloud.read().payments).toHaveLength(0);
});

test("link an hourly refill to a specific expense and undo without losing the debit", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/hydration/i.test(message.text())) errors.push(message.text()); });
  await page.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  const debit = { id: "chosen", amount: 5123.45, date: "2026-12-15", createdAt: "2026-12-15T02:30:00Z",
    category: "other", note: "Compute debit", smsKey: "receipt" };
  const hourlyCredit = { observedAt: "2026-12-14T14:30:00.000Z", balance: "8.5678", threshold: "1", rate: "3.7839" };
  const cloud = await billsFixture(context, page, [{
    id: "compute", name: "Compute", amount: 5000, currency: "MNT", category: "Software", essential: true,
    frequency: "hourly", nextDue: "2026-12-15", anchorDay: 15, paused: false, hourlyCredit, autopay: false, notes: "",
  }], { ...createDefaultAppData(), updatedAt: "2026-12-15T03:00:00Z", expenses: [debit,
    { ...debit, id: "other", note: "Another purchase", smsKey: "other" },
    { ...debit, id: "linked", note: "Already linked", smsKey: "linked", billId: "power" }] });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/subscriptions");
  await page.getByRole("button", { name: "Төлбөрийн үйлдлүүд · Compute" }).press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Үлдэгдлээс төлөх" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Төлсөн гэж тэмдэглэх" }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Төлбөрийг баталгаажуулах" })).toBeDisabled();
  await dialog.getByRole("searchbox").fill("compute");
  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await dialog.getByRole("radio", { name: /Compute debit/ }).tap();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Төлбөрийг баталгаажуулах" }).tap();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => cloud.read().payments.length).toBe(1);
  await expect.poll(() => cloud.spend()?.expenses[0].kind).toBe("reserved");
  const payment = cloud.read().payments[0];
  expect(payment.amount).toBe(debit.amount);
  expect(payment.paidOn).toBe(debit.date);
  expect(cloud.spend()?.expenses).toHaveLength(3);
  expect(cloud.spend()?.expenses[0].billOccurrenceId).toBe(payment.occurrenceId);
  expect(cloud.spend()?.expenses[1].billId).toBeUndefined();
  await page.reload();
  await expect(page.getByText("2027-02-08 02:30", { exact: true })).toBeVisible();
  expect(cloud.read().bills[0].nextDue > "2026-12-15").toBe(true);
  await page.getByRole("button", { name: "Засах Compute" }).tap();
  await expect(dialog.getByText(/Нөхөлт тооцсон үлдэгдэл · 4963.161/)).toBeVisible();
  await dialog.getByLabel("Үйлчилгээний одоогийн үлдэгдэл").fill("100");
  await expect(dialog.getByText(/Дараагийн төлбөрийн хугацаа ·/)).toBeVisible();
  await dialog.getByRole("button", { name: "Төлбөр хадгалах" }).tap();
  await expect.poll(() => cloud.read().bills[0].hourlyCredit?.balance).toBe("100");
  await expect(page.getByText("Төлсөн. Үйлчилгээний үлдэгдлээ шинэчилнэ үү.")).toHaveCount(0);
  await page.getByRole("tab", { name: /Төлбөрийн түүх/ }).tap();
  await page.getByRole("button", { name: /Төлбөрийг буцаах Compute/ }).click();
  await expect.poll(() => cloud.read().payments.length).toBe(0);
  await expect.poll(() => cloud.spend()?.expenses[0].billOccurrenceId).toBeUndefined();
  expect(cloud.spend()?.expenses[0].smsKey).toBe(debit.smsKey);
  expect(cloud.spend()?.expenses).toHaveLength(3);
  expect(cloud.read().bills[0].hourlyCredit).toMatchObject({ ...hourlyCredit,
    balance: "100", observedAt: "2026-12-15T04:00:00.000Z" });
  expect(errors).toEqual([]);
});

test("Spend selects an hourly bill even after a balance update and retries the same operation", async ({ page, context }) => {
  await page.clock.setFixedTime(new Date("2026-12-15T04:00:00Z"));
  await page.addInitScript(() => localStorage.setItem("life-v2-theme", "light"));
  const debit = { id: "chosen", amount: 5000, date: "2026-12-15", createdAt: "2026-12-15T02:30:00Z",
    category: "other", note: "Compute debit" };
  const cloud = await billsFixture(context, page, [{
    id: "compute", name: "Compute", amount: 5000, currency: "MNT", category: "Software",
    frequency: "hourly", nextDue: "2026-12-15", anchorDay: 15, paused: false, autopay: false, notes: "",
    hourlyCredit: { observedAt: "2026-12-15T03:30:00.000Z", balance: "240", threshold: "1", rate: "1" },
  }], { ...createDefaultAppData(), updatedAt: "2026-12-15T03:00:00Z", expenses: [debit] });
  const requests: object[] = [];
  await page.route("**/_serverFn/**", async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("submitExpenseBillPayment")) return route.fallback();
    const { data } = fromJSON(JSON.parse(route.request().postData()!)) as { data: { operationId: string } };
    requests.push(data);
    const result = requests.length === 1 ? { status: "retry" } : { status: "saved", operationId: data.operationId };
    await route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult(result) });
  });
  await page.goto("/spend/transactions");
  await page.getByRole("button", { name: "Дэлгэрэнгүй арга хэмжээ: Compute debit" }).click();
  await page.getByRole("button", { name: "Засах", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Төлбөрүүд/ }).click();
  await dialog.getByRole("button", { name: "Энэ төлбөрийг холбох" }).click();
  await expect(dialog.locator("#expense-bill option:checked")).toHaveText("Compute · Hourly нөхөлт");
  const save = dialog.getByRole("button", { name: "Өөрчлөлт хадгалах" });
  await save.click();
  await expect(dialog.getByText(/Төлөлтийг баталгаажуулж чадсангүй/)).toBeVisible();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({ billId: "compute", dueDate: cloud.read().bills[0].nextDue,
    expenseId: debit.id, amount: debit.amount, date: debit.date });
  expect(cloud.writes()).toBe(0);
});
