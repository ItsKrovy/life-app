import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "life_session", value: createHash("sha256").update("mnt-session-v1:fixture-password").digest("hex"), url: "http://127.0.0.1:3102", httpOnly: true }]);
  await context.addInitScript(() => {
    if (!localStorage.getItem("life:korean-grades-v1")) localStorage.setItem("life:korean-grades-v1", JSON.stringify({ updatedAt: "", grades: [] }));
  });
});

test("practice collects Korean answers, copies them, and retains them through reload and grade changes", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/korean");
  const answer5 = page.getByRole("textbox", { name: /Korean answer 5$/ });
  const answer7 = page.getByRole("textbox", { name: /Korean answer 7$/ });
  const collected = page.getByRole("textbox", { name: "Collected Korean answers" });
  await expect(answer5).toHaveValue("");
  await expect(page.getByText("Saves automatically in this browser only.", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Retry sync" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  const gradeCache = await page.evaluate(() => localStorage.getItem("life:korean-grades-v1"));
  const saveRequests: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/_serverFn/")) saveRequests.push(request.url());
  });
  await expect(page.getByRole("button", { name: "Copy all answers" })).toBeDisabled();
  await answer5.fill("어제 돈이 없어서 빵을 못 샀어요");
  await answer7.fill("시장에 가기 전에 가게에서 커피를 사고 싶어요");
  const expected = "5. 어제 돈이 없어서 빵을 못 샀어요 7. 시장에 가기 전에 가게에서 커피를 사고 싶어요";
  await expect(collected).toHaveValue(expected);
  // Wait past the old cloud-save debounce to catch an accidental sync.
  await page.waitForTimeout(750);
  expect(saveRequests).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("life:korean-grades-v1"))).toBe(gradeCache);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("life:korean-practice-v1")!).exercises[0].answer)).toBe("어제 돈이 없어서 빵을 못 샀어요");
  const answerBox = await answer5.boundingBox();
  const outputBox = await collected.boundingBox();
  expect(outputBox!.x).toBeGreaterThan(answerBox!.x + answerBox!.width);
  expect(await page.evaluate(async () => (await document.fonts.load('16px "Noto Sans KR Variable"', "한국어")).length)).toBeGreaterThan(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/korean-practice-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Copy all answers" }).click();
  await expect(page.getByRole("button", { name: "Copied!" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await page.getByLabel("One answer per line").check();
  await expect(collected).toHaveValue(expected.replace(" 7.", "\n7."));
  await page.reload();
  await expect(answer5).toHaveValue("어제 돈이 없어서 빵을 못 샀어요");
  await expect(collected).toHaveValue(expected);
  await page.getByRole("link", { name: "Weekly grades", exact: true }).click();
  await page.getByLabel("Date in the week").fill("2026-10-27");
  await page.getByLabel("Score", { exact: true }).fill("18");
  await page.getByLabel("Maximum score").fill("20");
  await page.getByRole("button", { name: "Save score", exact: true }).click();
  await page.getByRole("link", { name: "Practice sheet", exact: true }).click();
  await expect(collected).toHaveValue(expected);
  await page.getByRole("link", { name: "Weekly grades", exact: true }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("link", { name: "Practice sheet", exact: true }).click();
  await expect(collected).toHaveValue(expected);
});

test("legacy cached answers migrate to browser storage", async ({ page, context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem("life:korean-practice-v1")) localStorage.setItem("life:korean-grades-v1", JSON.stringify({
      updatedAt: "2026-10-27T12:00:00Z", grades: [],
      practice: { exercises: [{ number: 9, prompt: "I need bread.", answer: "빵이 필요해요" }] },
    }));
  });
  await page.goto("/korean");
  await expect(page.getByRole("textbox", { name: /Korean answer 9$/ })).toHaveValue("빵이 필요해요");
  await page.evaluate(() => localStorage.setItem("life:korean-grades-v1", JSON.stringify({ updatedAt: "", grades: [] })));
  await page.reload();
  await expect(page.getByRole("textbox", { name: /Korean answer 9$/ })).toHaveValue("빵이 필요해요");
});

test("practice stays editable when browser storage cannot save", async ({ page, context }) => {
  await context.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "life:korean-practice-v1") throw new DOMException("Quota exceeded", "QuotaExceededError");
      setItem.call(this, key, value);
    };
  });
  await page.goto("/korean");
  await page.getByRole("textbox", { name: /Korean answer 5$/ }).fill("빵이 필요해요");
  await expect(page.getByRole("alert")).toContainText("Browser storage is unavailable");
  await expect(page.getByRole("textbox", { name: "Collected Korean answers" })).toHaveValue("5. 빵이 필요해요");
});

test("pasted lessons generate inputs, retain unchanged answers, and fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/korean");
  await page.getByRole("button", { name: "Edit lesson" }).click();
  await page.getByLabel("Paste your lesson sentences").fill("**1.** I need money.\n**2.** This bread is cheap.\n**3.** My friend needs milk.");
  await page.getByRole("button", { name: "Update sheet" }).click();
  await expect(page.getByRole("textbox", { name: /Korean answer \d+$/ })).toHaveCount(3);
  await page.getByRole("textbox", { name: /Korean answer 1$/ }).fill("돈이 필요해요");
  await page.getByRole("textbox", { name: /Korean answer 2$/ }).fill("이 빵이 싸요");
  await expect(page.getByRole("textbox", { name: "Collected Korean answers" })).toHaveValue("1. 돈이 필요해요 2. 이 빵이 싸요");
  await page.getByRole("button", { name: "Edit lesson" }).click();
  await page.getByLabel("Paste your lesson sentences").fill("1. I need money.\n2. This bread is cheap.\n3. My friend needs milk.\n4. I like fruit.");
  await page.getByRole("button", { name: "Update sheet" }).click();
  await expect(page.getByRole("textbox", { name: /Korean answer 1$/ })).toHaveValue("돈이 필요해요");
  await expect(page.getByRole("textbox", { name: /Korean answer \d+$/ })).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/korean-practice-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Edit lesson" }).click();
  await page.getByLabel("Paste your lesson sentences").fill("1. Duplicate\n1. Duplicate");
  await page.getByRole("button", { name: "Update sheet" }).click();
  await expect(page.getByRole("alert")).toContainText("appears twice");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /Korean answer 1$/ })).toHaveValue("돈이 필요해요");
});

test("inline English clauses toggle green, leave skipped conditions orange, and reset when edited", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  const prompt = "Tomorrow morning, I have to take the bus. Before taking the bus, I want to buy vegetables at the market. If my friend needs eggs, I'm planning to buy eggs at that store after meeting my friend.";
  await page.goto("/korean");
  await page.getByRole("button", { name: "Edit lesson" }).click();
  await page.getByLabel("Paste your lesson sentences").fill(`1. ${prompt}\n2. Bring bread.`);
  await page.getByRole("button", { name: "Update sheet" }).click();
  const parts = page.getByRole("group", { name: "English clauses for answer 1", exact: true });
  const clauses = parts.getByRole("button");
  const condition = parts.getByRole("button", { name: "If my friend needs eggs,", exact: true });
  const mainClause = parts.getByRole("button", { name: "I'm planning to buy eggs at that store after meeting my friend.", exact: true });
  const answer = page.getByRole("textbox", { name: /Korean answer 1$/ });
  const marked = parts.locator(".korean-prompt-completed");
  const reviewSummary = page.getByRole("complementary", { name: "Your answers" }).getByRole("status").filter({ hasText: "clauses marked" });
  await expect(clauses).toHaveCount(6);
  await expect(parts.getByRole("checkbox")).toHaveCount(0);
  await expect(parts).toHaveText(prompt);
  await expect(clauses.first()).toBeDisabled();
  // An answer with full stops, but a missing condition, must never confirm itself.
  const incomplete = "내일 아침에 버스를 타야 해요. 버스를 타기 전에 시장에서 채소를 사고 싶어요. 친구를 만나고 나서 저 가게에서 계란을 사려고 해요.";
  await answer.fill(incomplete);
  await expect(marked).toHaveCount(0);
  for (const index of [0, 1, 2, 3, 5]) await clauses.nth(index).click();
  await expect(mainClause).toHaveAttribute("aria-pressed", "true");
  await expect(condition).toHaveAttribute("aria-pressed", "false");
  await expect(mainClause).toHaveCSS("color", "rgb(134, 214, 186)");
  await expect(condition).toHaveCSS("color", "rgb(234, 192, 130)");
  // Clauses flow across lines as ordinary paragraph text, including long clauses.
  expect(await mainClause.evaluate(element => element.getClientRects().length)).toBeGreaterThan(1);
  await expect(marked).toHaveCount(5);
  await expect(reviewSummary).toContainText("5 of 7 clauses marked. Review orange clauses before copying.");
  await page.getByRole("textbox", { name: /Korean answer 2$/ }).fill("빵을 가져오세요.");
  await page.getByRole("group", { name: "English clauses for answer 2", exact: true }).getByRole("button").click();
  await page.reload();
  await expect(answer).toHaveValue(incomplete);
  await expect(marked).toHaveCount(5);
  await expect(condition).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/korean-review-mobile.png", fullPage: true });
  await answer.fill(incomplete.replace("친구를 만나고", "제 친구가 계란이 필요하면 제 친구를 만나고"));
  await expect(marked).toHaveCount(0);
  await expect(page.getByRole("group", { name: "English clauses for answer 2", exact: true }).getByRole("button")).toHaveAttribute("aria-pressed", "true");
  // The corrected Korean has no commas. Each English part can still be confirmed.
  for (const clause of await clauses.all()) await clause.click();
  await expect(reviewSummary).toContainText("7 of 7 clauses marked. All clauses marked.");
  await condition.focus();
  await condition.press("Enter");
  await expect(condition).toHaveAttribute("aria-pressed", "false");
  await expect(marked).toHaveCount(5);
  await condition.press("Space");
  await expect(condition).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Copy all answers" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`1. ${incomplete.replace("친구를 만나고", "제 친구가 계란이 필요하면 제 친구를 만나고")} 2. 빵을 가져오세요.`);
  await page.getByRole("button", { name: "Edit lesson" }).click();
  await page.getByLabel("Paste your lesson sentences").fill(`1. ${prompt}\n2. Bring bread.\n3. Bring milk.`);
  await page.getByRole("button", { name: "Update sheet" }).click();
  await expect(marked).toHaveCount(6);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/korean-review-desktop.png", fullPage: true });
  await answer.fill("");
  await expect(marked).toHaveCount(0);
  await expect(clauses.first()).toBeDisabled();
});

test("local spelling underlines typos, pauses for composition, and works offline without changing answers", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/korean");
  await expect(page.getByText("Spelling only · checked on this device.", { exact: false })).toBeVisible({ timeout: 30_000 });
  const answer = page.getByRole("textbox", { name: /Korean answer 5$/ });
  const underlines = answer.locator("..").locator(".korean-misspelling");
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await context.setOffline(true);
  await answer.fill("안녕하세요 학교에 가요 안녕하세욯");
  await expect(underlines).toHaveText(["안녕하세욯"]);
  await expect(answer).toHaveValue("안녕하세요 학교에 가요 안녕하세욯");
  await expect(page.getByRole("textbox", { name: "Collected Korean answers" })).toHaveValue("5. 안녕하세요 학교에 가요 안녕하세욯");
  await answer.dispatchEvent("compositionstart", { data: "ㅎ" });
  await expect(underlines).toHaveCount(0);
  await answer.fill("안녕하세욯 사괗");
  await page.waitForTimeout(400);
  await expect(underlines).toHaveCount(0);
  await answer.dispatchEvent("compositionend", { data: "괗" });
  await expect(underlines).toHaveText(["안녕하세욯", "사괗"]);
  await answer.fill("안녕하세요 사과");
  await expect(underlines).toHaveCount(0);
  await answer.fill("먹어요 밥을 나는");
  await page.waitForTimeout(400);
  await expect(underlines).toHaveCount(0);
  const longAnswer = "안녕하세요 학교에 가요 사괗\n".repeat(12);
  await answer.fill(longAnswer);
  await expect(underlines).toHaveCount(12);
  await answer.evaluate(element => {
    element.style.height = "160px";
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => answer.evaluate(element => {
    const mirror = element.parentElement!.querySelector<HTMLElement>(".korean-spelling-mirror")!;
    return mirror.style.width === `${element.clientWidth}px` && mirror.style.transform.includes(`${-element.scrollTop}px`);
  })).toBe(true);
  await page.screenshot({ path: "test-results/korean-spelling-mobile.png", fullPage: true });
  expect(requests.filter(url => !/\.(woff2?|ttf)(\?|$)/.test(url))).toEqual([]);
  expect(errors).toEqual([]);
  await context.setOffline(false);
  await page.reload();
  await expect(answer).toHaveValue(longAnswer);
  await expect(underlines).toHaveCount(12);
});

test("a failed dictionary load leaves editing available and can be retried", async ({ page }) => {
  await page.route(/index\.aff/, route => route.abort());
  await page.goto("/korean");
  const retry = page.getByRole("button", { name: "Retry spelling check" });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  const answer = page.getByRole("textbox", { name: /Korean answer 5$/ });
  await answer.fill("안녕하세욯");
  await expect(page.getByRole("textbox", { name: "Collected Korean answers" })).toHaveValue("5. 안녕하세욯");
  await page.unroute(/index\.aff/);
  await retry.click();
  await expect(answer.locator("..").locator(".korean-misspelling")).toHaveText(["안녕하세욯"]);
});
