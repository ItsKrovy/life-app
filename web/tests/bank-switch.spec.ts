import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON } from "seroval";
import { serverResult } from "./fixtures/server-result";
import { createDefaultAppData } from "../src/modules/spend/types";
import { applyNewBalance } from "../src/modules/spend/lib/archive";
import { applySms } from "../src/modules/spend/lib/sms";
import { normalizeAppData } from "../src/modules/spend/lib/appData";
import type { BankSwitchCommand } from "../src/modules/spend/lib/bank-switch";
import { switchPayload, transitionBankSwitch } from "../src/modules/spend/lib/bank-switch.server";

test.use({ timezoneId: "Asia/Ulaanbaatar" });

for (const correct of [false, true]) test(`bank switch needs two receipts and exact confirmation, ${correct ? "corrected fee and bank hold" : "original plan"}`, async ({ page, context }) => {
  await context.addCookies([{ name: "life_session",
    value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  const now = new Date("2026-11-24T04:00:00Z");
  const before = normalizeAppData(applyNewBalance(createDefaultAppData(), {
    amount: 3100100, endDate: "2026-12-21", saveThisMonth: false, now: new Date("2026-11-02T04:00:00Z"),
  }));
  before.settings.smsSender = "TDB";
  let cloud = before;
  const actions: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions") && !name.includes("bank-switch.functions")) return route.continue();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string } & BankSwitchCommand } : null;
    let result: unknown;
    if (name.includes("submitBankSwitch")) {
      const command = request!.data;
      actions.push(command.action);
      const time = command.action === "start" ? new Date("2026-11-24T03:00:00Z") : now;
      const next = transitionBankSwitch(cloud, command, time, {});
      if (next) cloud = switchPayload({ data: cloud }, next, time, before).data;
      result = { ok: true, operationId: command.operationId };
    } else if (name.includes("getStorageStatus")) {
      const service = { configured: true, connected: true };
      result = { blob: service, supabase: service, coordinator: service };
    } else if (name.includes("getBlobStatus")) result = { configured: true, connected: true };
    else if (name.includes("loadPlannerStateFromBlob")) result = { ok: true, envelope: null };
    else if (name.includes("loadJsonBlob")) result = { ok: true,
      envelope: request?.data.pathname === "spend/data.json" ? { updatedAt: cloud.updatedAt, data: cloud } : null };
    else if (name.includes("saveJsonBlob")) {
      if (request?.data.pathname === "spend/data.json") actions.push("unexpected-save");
      result = { ok: true, updatedAt: cloud.updatedAt };
    } else return route.continue();
    return route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: serverResult(result) });
  });
  await page.clock.install({ time: now });
  await page.goto("/spend/settings");
  const panel = page.getByRole("region", { name: /Банк солих/ });
  await expect(panel.getByText("Нөөцлөөд эхлүүлэх")).toBeEnabled();
  expect(actions).toEqual([]);
  await panel.locator("#tdb").fill(correct ? "3100200" : "3100100");
  await panel.locator("#opening").fill("10.57");
  await panel.locator("#fee").fill("100");
  await panel.locator("#switchSender").selectOption("132525");
  await panel.getByText("Нөөцлөөд эхлүүлэх").press("Enter");
  await expect(panel).toContainText("SMS хүлээж байна");
  await expect(panel.locator("#available")).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  if (correct) {
    await panel.getByText("Шилжүүлсэн дүнг засах").click();
    await panel.locator("#transfer").fill("3100000");
    await panel.locator("#tdbHeld").fill("7501.45");
    await panel.locator("#actualFee").fill("200");
    await panel.locator("#receiptMinute").fill("2026-11-24T10:50");
    await panel.getByText("Дүнг хадгалах").click();
    await expect(panel).toContainText("2026-11-24 10:50");
    await expect(panel).toContainText("Шилжүүлсэн дүнг хадгаллаа");
    await expect(panel.locator("#available")).toHaveCount(0);
  }
  for (const [sender, body] of [
    ["132525", "110*****02 has been credited with 3,100,000.00. Date: 2026-11-24. Remarks: Salary Balance: 3,100,010.57,"],
    ["TDB", `TDB: Tanii 4000000000 dansnaas -3,100,000.00 MNT zarlaga hiigdej bolomjit uldegdel ${correct ? "7,501.45" : "0.00"} bolloo. 11.24.26`],
  ] as const) {
    cloud = { ...applySms(cloud, body, now, null, correct ? "2026-11-24T02:51:00Z" : "2026-11-24T03:10:00Z",
      now, correct ? "balance-refresh" : "relay", sender, correct ? cloud.bankSwitch?.id : undefined).data,
      updatedAt: new Date(Date.parse(cloud.updatedAt) + 1000).toISOString() };
    await panel.getByText("Төлөв шинэчлэх").click();
    if (sender === "132525") await expect(panel.locator("#available")).toHaveCount(0);
  }
  await panel.locator("#available").fill("3100010.57");
  if (correct) await expect(panel.getByRole("checkbox")).toHaveAccessibleName(/Түгжсэн дүн/);
  await panel.getByRole("checkbox").check();
  await panel.getByText("Шилжилтийг батлах").click();
  await expect(panel).toContainText("Голомт банк руу шилжсэн");
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(actions).toEqual(correct ? ["start", "correct", "confirm"] : ["start", "confirm"]);
  expect(errors).toEqual([]);
});
