import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";

test("watchlist can be reordered, edited, and restored locally without a TMDB key", async ({ page, context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await context.addInitScript(() => {
    if (localStorage.getItem("life:movies-v1")) return;
    const base = { overview: "A story to come back to.", posterPath: "", year: "2026", seasons: [], episodeCount: 0, status: "planning", notes: "", addedAt: "2026-10-07T12:00:00.000Z", episodes: {}, currentSeason: 1 };
    localStorage.setItem("life:movies-v1", JSON.stringify({ updatedAt: "2026-10-07T12:00:00.000Z", items: [
      { ...base, id: 1, mediaType: "movie", title: "First Film" },
      { ...base, id: 2, mediaType: "movie", title: "Second Film" },
    ] }));
  });
  await page.goto("/movies");
  await expect(page.getByRole("heading", { name: "Үзэх жагсаалт", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Second Film · Дээш шилжүүлэх" }).click();
  await expect(page.getByRole("article").first()).toContainText("Second Film");
  await page.getByRole("button", { name: "Second Film", exact: true }).click();
  await page.getByRole("combobox", { name: "Төлөв", exact: true }).selectOption("watching");
  await page.getByLabel("Таны тэмдэглэл / хаана зогсоосон").fill("Stopped at 24:30");
  await page.getByRole("button", { name: "тэмдэглэлийг хадгалах", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Second Film", exact: true }).click();
  await expect(page.getByLabel("Таны тэмдэглэл / хаана зогсоосон")).toHaveValue("Stopped at 24:30");
  await expect(page.getByRole("combobox", { name: "Төлөв", exact: true })).toHaveValue("watching");
  await page.getByRole("button", { name: "Үзэх жагсаалтад буцах", exact: false }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Second Film", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await page.getByRole("navigation", { name: "Гар утасны үндсэн цэс" }).boundingBox())!.height).toBeLessThan(100);
  await page.screenshot({ path: "/tmp/movies-mobile-web.png", fullPage: true });
  await page.getByLabel("Кино, цуврал хайх").fill("A missing key test");
  await page.getByRole("button", { name: "Хайх", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("тохируулаагүй");
});


test("Android movie endpoint requires mobile credentials and rejects browser-origin requests", async ({ request }) => {
  const url = "/api/kotlin?module=movies";
  expect((await request.post(url, { data: { action: "read" } })).status()).toBe(401);
  expect((await request.post(url, { headers: { "x-mobile-secret": "wrong" }, data: { action: "read" } })).status()).toBe(401);
  // Nitro blocks cross-site requests before the app can check the Origin header.
  const browserRead = (origin: string) => request.post(url, {
    headers: { "x-mobile-secret": "fixture-mobile", origin }, data: { action: "read" },
  });
  const crossSite = await browserRead("https://example.com");
  expect(crossSite.status()).toBe(403);
  expect(crossSite.headers()["x-dev-access"]).toBe("cross-site");
  expect((await browserRead("http://127.0.0.1:3102")).status()).toBe(401);
  const search = await request.post(url, { headers: { "x-mobile-secret": "fixture-mobile" }, data: { action: "search", query: "A movie" } });
  expect(search.status()).toBe(400);
  expect((await search.json()).error).toContain("тохируулаагүй");
});
