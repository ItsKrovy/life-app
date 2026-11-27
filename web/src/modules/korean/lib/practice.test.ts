import test from "node:test";
import assert from "node:assert/strict";
import { countCompletedSentences, formatAnswers, keepPracticeAnswers, normalizePractice, parsePrompts, splitPromptSentences, starterPrompts } from "./practice";
import { normalizeGrades } from "./types";

test("pasted Markdown keeps exercise numbers and joins wrapped sentences", () => {
  const exercises = parsePrompts("**5.** Because I didn't have money yesterday,\r\nI couldn't buy bread.\r\n**6.** Since my friend needs milk, I will buy milk tomorrow.");
  assert.deepEqual(exercises.map(({ number, prompt }) => ({ number, prompt })), [
    { number: 5, prompt: "Because I didn't have money yesterday, I couldn't buy bread." },
    { number: 6, prompt: "Since my friend needs milk, I will buy milk tomorrow." },
  ]);
  assert.deepEqual(parsePrompts("5\\. First\n6) Second").map(e => e.number), [5, 6]);
  assert.deepEqual(parsePrompts("I need money.\n\nThis bread is cheap.").map(e => e.number), [1, 2]);
  assert.throws(() => parsePrompts("1. First\n1. Second"), /хоёр удаа/);
  assert.throws(() => parsePrompts("  "), /өгүүлбэрийг оруулна/);
  assert.throws(() => parsePrompts("5. "), /өгүүлбэрийг оруулна/);
});

test("collected answers preserve Korean and original numbers while skipping blanks", () => {
  const exercises = parsePrompts(starterPrompts);
  exercises[0].answer = "어제 돈이 없어서 빵을 못 샀어요";
  exercises[2].answer = " 시장에 가기 전에\n가게에서 커피를 사고 싶어요 ";
  const answers = ["5. 어제 돈이 없어서 빵을 못 샀어요", "7. 시장에 가기 전에 가게에서 커피를 사고 싶어요"];
  assert.equal(formatAnswers(exercises), answers.join(" "));
  assert.equal(formatAnswers(exercises, "\n"), answers.join("\n"));
  assert.equal(formatAnswers(parsePrompts(starterPrompts)), "");
});

test("editing a lesson retains answers only for the same numbered sentence", () => {
  const previous = parsePrompts("5. First\n6. Second");
  previous[0].answer = "첫 번째";
  previous[1].answer = "두 번째";
  const updated = keepPracticeAnswers(parsePrompts("6. Second\n5. Different\n7. New"), previous);
  assert.deepEqual(updated.map(e => e.answer), ["두 번째", "", ""]);
});

test("practice stays out of normalized cloud grades", () => {
  const data = { updatedAt: "2026-10-27", grades: [{ week: "2026-10-26", score: 18, total: 20, notes: "" }] };
  const practice = { exercises: [{ number: 1, prompt: "Practice", answer: "한글 입력 중" }] };
  assert.deepEqual(normalizeGrades({ ...data, practice }), data);
  assert.deepEqual(normalizeGrades(data), data);
  assert.deepEqual(normalizePractice({ exercises: [null, { number: 1, prompt: "Valid", answer: "답" }, { number: 1, prompt: "Duplicate" }, { number: -1, prompt: "Invalid" }] }).exercises, [{ number: 1, prompt: "Valid", answer: "답" }]);
});

test("the prompt tracker groups clauses and keeps the original sentence text", () => {
  const prompt = "Tomorrow morning, I have to take the bus. Before taking the bus, I want to buy vegetables at the market. If my friend needs eggs, I'm planning to buy eggs at that store after meeting my friend.";
  const sentences = splitPromptSentences(prompt);
  assert.deepEqual(sentences.map(sentence => sentence.trim()), [
    "Tomorrow morning, I have to take the bus.",
    "Before taking the bus, I want to buy vegetables at the market.",
    "If my friend needs eggs, I'm planning to buy eggs at that store after meeting my friend.",
  ]);
  assert.equal(sentences.join(""), prompt);
});

test("prompt sentences keep decimal numbers, closing quotes, and an unpunctuated ending", () => {
  for (const [prompt, expected] of [
    ['They said, “It costs 3.50.” Bring cash', ['They said, “It costs 3.50.”', "Bring cash"]],
    ["First， second。 Third．", ["First， second。", "Third．"]],
    ["No punctuation", ["No punctuation"]],
    ["", []],
  ] as const) {
    const sentences = splitPromptSentences(prompt);
    assert.deepEqual(sentences.map(sentence => sentence.trim()), expected);
    assert.equal(sentences.join(""), prompt);
  }
});

test("only periods ending answer text advance the tracker", () => {
  assert.equal(countCompletedSentences(""), 0);
  assert.equal(countCompletedSentences("..."), 0);
  assert.equal(countCompletedSentences("빵은 3.50, 우유는 2.25"), 0);
  assert.equal(countCompletedSentences("빵은 3.50이에요. 우유는"), 1);
  assert.equal(countCompletedSentences("빵은 3.50이에요.우유는 2.25예요。"), 2);
  assert.equal(countCompletedSentences("“빵이 필요해요...” ... 우유도 필요해요． "), 2);
});

test("saved sheets with manual clause marks keep their prompts and answers", () => {
  const exercise = { number: 1, prompt: "If it rains, take the bus.", answer: "비가 오면 버스를 타세요." };
  assert.deepEqual(normalizePractice({ exercises: [{ ...exercise, checkedParts: [0, 1] }] }), { exercises: [exercise] });
});
