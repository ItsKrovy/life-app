import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { GamingData } from "../src/modules/gaming/lib/types";

test("plan, reorder, time and annotate commander investments on one page", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"),
    url: "http://127.0.0.1:3102", httpOnly: true }]);
  let cloud: GamingData | undefined;
  let saves = 0;
  await page.route("**/_serverFn/**", async route => {
    const url = new URL(route.request().url());
    const name = Buffer.from(url.pathname.split("/").pop()!, "base64url").toString();
    if (!name.includes("/lib/blob.functions")) return route.continue();
    const payload = route.request().postData() ?? url.searchParams.get("payload");
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname: string; value?: GamingData } } : undefined;
    const gaming = request?.data?.pathname === "gaming/data.json";
    const service = { connected: true, configured: true };
    let result: unknown;
    if (name.includes("getStorageStatus")) result = { coordinator: service, blob: service, supabase: service };
    else if (name.includes("getBlobStatus")) result = service;
    else if (name.includes("loadJsonBlob") || name.includes("loadPlannerStateFromBlob")) {
      result = { ok: true, envelope: gaming && cloud ? { updatedAt: cloud.updatedAt, data: cloud } : null };
    } else if (name.includes("saveJsonBlob") && gaming) {
      saves++;
      cloud = request!.data.value!;
      result = { ok: true, updatedAt: cloud.updatedAt, value: cloud };
    } else return route.continue();
    await route.fulfill({ contentType: "application/json", headers: { "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) });
  });
  await page.clock.setFixedTime(new Date("2026-11-10T09:00:00Z"));
  await page.goto("/gaming");
  await page.getByRole("button", { name: "Start investment" }).click();
  await page.getByRole("dialog").getByLabel("Commander name").fill("Sun Tzu");
  await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click();
  await page.getByLabel("Note for Sun Tzu").fill("Save sculptures for the last skill.");
  for (const name of ["Joan of Arc", "Custom commander"]) {
    await page.getByLabel("Add commander to queue").fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  const custom = page.getByRole("listitem").filter({ hasText: "Custom commander" });
  await custom.locator("summary").click();
  await custom.getByLabel("Note for Custom commander").fill("Pair with Joan.");
  await custom.getByRole("button", { name: "Move Custom commander up" }).click();
  await expect(page.getByRole("listitem").first()).toContainText("Custom commander");
  await expect.poll(() => cloud?.commanders.find(c => c.name === "Custom commander")?.note).toBe("Pair with Joan.");
  const beforeReload = saves;
  await page.reload();
  await expect(page.getByLabel("Note for Sun Tzu")).toHaveValue("Save sculptures for the last skill.");
  expect(saves).toBe(beforeReload);
  await page.clock.setFixedTime(new Date("2026-11-13T11:00:00Z"));
  await page.getByRole("button", { name: "Mark as maxed" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mark as maxed" }).click();
  const completed = page.locator("details").filter({ has: page.locator("summary", { hasText: "Sun Tzu" }) });
  await expect(completed.locator("summary")).toContainText("3d 2h");
  await completed.locator("summary").click();
  await page.getByLabel("Note for Sun Tzu").fill("Maxed before KvK.");
  await expect(custom).toContainText("Est. max");
  await page.getByRole("button", { name: "Start investment" }).click();
  await expect(page.getByLabel("Note for Custom commander")).toHaveValue("Pair with Joan.");
  await expect.poll(() => cloud?.commanders.find(c => c.name === "Sun Tzu")?.note).toBe("Maxed before KvK.");
  await expect(page).toHaveURL(/\/gaming$/);
  const beforeRefresh = saves;
  cloud = { ...cloud!, commanders: cloud!.commanders.map(c => c.name === "Custom commander" ? { ...c, note: "Updated on another device." } : c) };
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.getByLabel("Note for Custom commander")).toHaveValue("Updated on another device.");
  expect(saves).toBe(beforeRefresh);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: "/tmp/agent-browser/gaming-desktop.png", fullPage: true });
});
