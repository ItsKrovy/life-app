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
  const answer5 = page.getByRole("textbox", { name: /Солонгос хариулт 5$/ });
  const answer7 = page.getByRole("textbox", { name: /Солонгос хариулт 7$/ });
  const collected = page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" });
  await expect(answer5).toHaveValue("");
  await expect(page.getByText("Зөвхөн энэ хөтөчт автоматаар хадгална.", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Синк дахин хийх" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  const gradeCache = await page.evaluate(() => localStorage.getItem("life:korean-grades-v1"));
  const saveRequests: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/_serverFn/")) saveRequests.push(request.url());
  });
  await expect(page.getByRole("button", { name: "Бүх хариултыг хуулбарлуулаарай" })).toBeDisabled();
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
  await page.getByRole("button", { name: "Бүх хариултыг хуулбарлуулаарай" }).click();
  await expect(page.getByText("Хариулуудыг хавтан дээр хуулбарласан", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await page.getByLabel("Нэг шугамд нэг хариулт").check();
  await expect(collected).toHaveValue(expected.replace(" 7.", "\n7."));
  await page.reload();
  await expect(answer5).toHaveValue("어제 돈이 없어서 빵을 못 샀어요");
  await expect(collected).toHaveValue(expected);
  await page.getByRole("link", { name: "Долоо хоногийн дүн", exact: true }).click();
  await page.getByLabel("Долооны өдөр").fill("2026-10-27");
  await page.getByLabel("Оноо", { exact: true }).fill("18");
  await page.getByLabel("Дээд оноо").fill("20");
  await page.getByRole("button", { name: "Оноо хадгалах", exact: true }).click();
  await page.getByRole("link", { name: "Практик хуудас", exact: true }).click();
  await expect(collected).toHaveValue(expected);
  await page.getByRole("link", { name: "Долоо хоногийн дүн", exact: true }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Устгах", exact: true }).click();
  await page.getByRole("link", { name: "Практик хуудас", exact: true }).click();
  await expect(collected).toHaveValue(expected);
});

test("copy failure selects the answers for manual copy and keeps guidance visible", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/korean");
  await page.getByRole("textbox", { name: /Солонгос хариулт 5$/ }).fill("빵이 필요해요");
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "writeText", {
    configurable: true,
    value: () => Promise.reject(new DOMException("Clipboard blocked", "NotAllowedError")),
  }));
  const copy = page.getByRole("button", { name: "Бүх хариултыг хуулбарлуулаарай" });
  await copy.press("Enter");
  const output = page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" });
  await expect(output).toBeFocused();
  expect(await output.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe("5. 빵이 필요해요");
  await expect(page.getByRole("alert").filter({ hasText: "Түр санах ойд хандаж чадсангүй" })).toBeVisible();
  await expect(page.getByText("Хариулуудыг хавтан дээр хуулбарласан", { exact: true })).toHaveCount(0);

  await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, "writeText"));
  await copy.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Түр санах ойд хандаж чадсангүй" })).toHaveCount(0);
  await expect(page.getByText("Хариулуудыг хавтан дээр хуулбарласан", { exact: true })).toBeVisible();
  await expect(copy).toBeFocused();
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const dismiss = page.getByRole("button", { name: "Мэдэгдэл хаах" });
  await expect(dismiss).toBeFocused();
  await dismiss.press("Enter");
  await expect(page.getByText("Хариулуудыг хавтан дээр хуулбарласан", { exact: true })).toHaveCount(0);
  await expect(copy).toBeFocused();
});

test("legacy cached answers migrate to browser storage", async ({ page, context }) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem("life:korean-practice-v1")) localStorage.setItem("life:korean-grades-v1", JSON.stringify({
      updatedAt: "2026-10-27T12:00:00Z", grades: [],
      practice: { exercises: [{ number: 9, prompt: "I need bread.", answer: "빵이 필요해요" }] },
    }));
  });
  await page.goto("/korean");
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 9$/ })).toHaveValue("빵이 필요해요");
  await page.evaluate(() => localStorage.setItem("life:korean-grades-v1", JSON.stringify({ updatedAt: "", grades: [] })));
  await page.reload();
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 9$/ })).toHaveValue("빵이 필요해요");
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
  await page.getByRole("textbox", { name: /Солонгос хариулт 5$/ }).fill("빵이 필요해요");
  await expect(page.getByRole("alert")).toContainText("Хөтчийн хадгалалт ажиллахгүй байна");
  await expect(page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" })).toHaveValue("5. 빵이 필요해요");
});

test("one-click paste prepares the sheet, retains unchanged answers, and fits a phone screen", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/korean");
  const lesson = "**1.** I need money.\n**2.** This bread is cheap.\n**3.** My friend needs milk.";
  const paste = page.getByRole("button", { name: "Сургалтыг элсүүлнэ", exact: true });
  await page.evaluate(text => navigator.clipboard.writeText(text), lesson);
  await paste.click();
  const editor = page.getByLabel("Сургалтын өгүүлбэрийг хавсаргана уу");
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт \d+$/ })).toHaveCount(3);
  await expect(editor).toHaveCount(0);
  await page.getByRole("textbox", { name: /Солонгос хариулт 1$/ }).fill("돈이 필요해요");
  await page.getByRole("textbox", { name: /Солонгос хариулт 2$/ }).fill("이 빵이 싸요");
  await expect(page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" })).toHaveValue("1. 돈이 필요해요 2. 이 빵이 싸요");
  await page.evaluate(text => navigator.clipboard.writeText(text), `${lesson}\n4. I like fruit.`);
  await paste.click();
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт \d+$/ })).toHaveCount(4);
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 1$/ })).toHaveValue("돈이 필요해요");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/korean-practice-mobile.png", fullPage: true });
  const invalidLesson = "1. Duplicate\n1. Duplicate";
  await page.evaluate(text => navigator.clipboard.writeText(text), invalidLesson);
  await paste.click();
  await expect(page.getByRole("alert")).toContainText("хоёр удаа");
  await expect(editor).toHaveValue(invalidLesson);
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "Цуцлах", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 1$/ })).toHaveValue("돈이 필요해요");
  await page.reload();
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт \d+$/ })).toHaveCount(4);
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 1$/ })).toHaveValue("돈이 필요해요");
});

test("pasting a lesson asks before removing saved answers", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/korean");
  const answer = page.getByRole("textbox", { name: /Солонгос хариулт 5$/ });
  await answer.fill("빵이 필요해요");
  await page.evaluate(() => navigator.clipboard.writeText("1. Bring bread."));
  const paste = page.getByRole("button", { name: "Сургалтыг элсүүлнэ", exact: true });
  await paste.press("Enter");
  await expect(paste).toBeEnabled();
  await expect(answer).toHaveValue("빵이 필요해요");

  page.once("dialog", dialog => dialog.accept());
  await paste.press("Enter");
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт 1$/ })).toHaveValue("");
  await expect(answer).toHaveCount(0);
  await expect(page.getByLabel("Сургалтын өгүүлбэрийг хавсаргана уу")).toHaveCount(0);
});

test("empty or blocked lesson clipboard keeps the draft available for manual paste", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/korean");
  await page.evaluate(() => navigator.clipboard.writeText(" \n "));
  const paste = page.getByRole("button", { name: "Сургалтыг элсүүлнэ", exact: true });
  await paste.press("Enter");
  const editor = page.getByLabel("Сургалтын өгүүлбэрийг хавсаргана уу");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(/^5\. Because/);
  await expect(page.getByRole("alert")).toContainText("Түр санах ой хоосон байна");

  const draft = "1. I need money.";
  await editor.fill(draft);
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, "readText", {
    configurable: true,
    value: () => Promise.reject(new DOMException("Clipboard blocked", "NotAllowedError")),
  }));
  await paste.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Түр санах ойд хандаж чадсангүй");
  await expect(editor).toHaveValue(draft);
  await editor.fill(`${draft}\n2. This bread is cheap.`);
  await page.getByRole("button", { name: "Шинэчлэлийн хуудас" }).click();
  await expect(page.getByRole("textbox", { name: /Солонгос хариулт \d+$/ })).toHaveCount(2);
});

test("typing a Korean period turns the next English sentence green", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  const prompt = "Tomorrow morning, I have to take the bus. Before taking the bus, I want to buy vegetables at the market. If my friend needs eggs, I'm planning to buy eggs at that store after meeting my friend.";
  await page.goto("/korean");
  await page.getByRole("button", { name: "Сургалтыг засварлах" }).click();
  await page.getByLabel("Сургалтын өгүүлбэрийг хавсаргана уу").fill(`1. ${prompt}\n2. Bring bread.`);
  await page.getByRole("button", { name: "Шинэчлэлийн хуудас" }).click();
  const list = page.getByRole("list", { name: "Хариулт өгөх англи хэлний өгүүлбэрүүд 1", exact: true });
  const sentences = list.getByRole("listitem");
  const answer = page.getByRole("textbox", { name: /Солонгос хариулт 1$/ });
  const summary = page.getByRole("status").filter({ hasText: /өгүүлбэрээс .* тэмдэглэсэн/ });
  const first = "내일 아침에 버스를 타야 해요";
  const second = "버스를 타기 전에 시장에서 채소를 사고 싶어요";
  const third = "제 친구가 계란이 필요하면 친구를 만나고 나서 저 가게에서 계란을 사려고 해요";
  const complete = `${first}. ${second}. ${third}.`;
  await expect(sentences).toHaveCount(3);
  await expect(sentences.first()).toContainText("Tomorrow morning, I have to take the bus.");
  await expect(list.getByRole("button")).toHaveCount(0);
  await answer.fill(`${first},`);
  await expect(summary).toHaveText("4 өгүүлбэрээс 0-г тэмдэглэсэн");
  await answer.press("Backspace");
  await answer.press(".");
  await expect(answer).toBeFocused();
  await expect(sentences.first()).toHaveCSS("color", "rgb(134, 214, 186)");
  await expect(sentences.nth(1)).toHaveCSS("color", "rgb(234, 192, 130)");
  await expect(summary).toHaveText("4 өгүүлбэрээс 1-г тэмдэглэсэн");
  await answer.fill(`${first}. ${second}. ${third}`);
  await expect(summary).toHaveText("4 өгүүлбэрээс 2-г тэмдэглэсэн");
  await page.getByRole("textbox", { name: /Солонгос хариулт 2$/ }).fill("빵을 가져오세요.");
  await page.reload();
  await expect(answer).toHaveValue(`${first}. ${second}. ${third}`);
  await expect(summary).toHaveText("4 өгүүлбэрээс 3-г тэмдэглэсэн");
  await expect(sentences.nth(2)).toContainText("үлдсэн.");
  await expect(sentences.nth(2)).toHaveCSS("color", "rgb(234, 192, 130)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/korean-review-mobile.png", fullPage: true });
  await answer.press("Control+End");
  await answer.press(".");
  await expect(summary).toHaveText("4 өгүүлбэрээс 4-г тэмдэглэсэн");
  await answer.press("Backspace");
  await expect(summary).toHaveText("4 өгүүлбэрээс 3-г тэмдэглэсэн");
  await answer.press(".");
  await answer.press(".");
  await expect(summary).toHaveText("4 өгүүлбэрээс 4-г тэмдэглэсэн");
  await answer.press("Backspace");
  await page.getByRole("button", { name: "Бүх хариултыг хуулбарлуулаарай" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`1. ${complete} 2. 빵을 가져오세요.`);
  await page.getByRole("button", { name: "Сургалтыг засварлах" }).click();
  await page.getByLabel("Сургалтын өгүүлбэрийг хавсаргана уу").fill(`1. ${prompt}\n2. Bring bread.\n3. Bring milk.`);
  await page.getByRole("button", { name: "Шинэчлэлийн хуудас" }).click();
  await expect(summary).toHaveText("5 өгүүлбэрээс 4-г тэмдэглэсэн");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-results/korean-review-desktop.png", fullPage: true });
  await answer.fill("");
  await expect(summary).toHaveText("5 өгүүлбэрээс 1-г тэмдэглэсэн");
});

test("local spelling underlines typos, pauses for composition, and works offline without changing answers", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/korean");
  await expect(page.getByText("Зөв бичих дүрмийг энэ төхөөрөмж дээр шалгана.", { exact: false })).toBeVisible({ timeout: 30_000 });
  const answer = page.getByRole("textbox", { name: /Солонгос хариулт 5$/ });
  const underlines = answer.locator("..").locator(".korean-misspelling");
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await context.setOffline(true);
  await answer.fill("안녕하세요 학교에 가요 안녕하세욯");
  await expect(underlines).toHaveText(["안녕하세욯"]);
  await expect(answer).toHaveValue("안녕하세요 학교에 가요 안녕하세욯");
  await expect(page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" })).toHaveValue("5. 안녕하세요 학교에 가요 안녕하세욯");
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
  const shortHeight = await answer.evaluate(element => element.clientHeight);
  await answer.press("End");
  await page.keyboard.insertText(" 안녕하세요 학교에 가요".repeat(12));
  await expect(answer).toBeFocused();
  await expect.poll(() => answer.evaluate(element => element.clientHeight)).toBeGreaterThan(shortHeight);
  await expect.poll(() => answer.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0);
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
  await expect.poll(() => answer.evaluate(element => element.clientHeight)).toBeGreaterThan(shortHeight);
  await answer.fill("");
  await expect.poll(() => answer.evaluate(element => element.clientHeight)).toBe(shortHeight);
});

test("a failed dictionary load leaves editing available and can be retried", async ({ page }) => {
  await page.route(/index\.aff/, route => route.abort());
  await page.goto("/korean");
  const retry = page.getByRole("button", { name: "Зохиоллын шалгалтыг дахин туршаарай" });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  const answer = page.getByRole("textbox", { name: /Солонгос хариулт 5$/ });
  await answer.fill("안녕하세욯");
  await expect(page.getByRole("textbox", { name: "Солонгос хэлний хариулт цуглуулсан" })).toHaveValue("5. 안녕하세욯");
  await page.unroute(/index\.aff/);
  await retry.click();
  await expect(answer.locator("..").locator(".korean-misspelling")).toHaveText(["안녕하세욯"]);
});
