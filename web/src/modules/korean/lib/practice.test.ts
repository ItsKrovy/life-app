import test from "node:test";
import assert from "node:assert/strict";
import { formatAnswers, keepPracticeAnswers, normalizePractice, parsePrompts, splitPromptParts, starterPrompts } from "./practice";
import { normalizeGrades } from "./types";

test("pasted Markdown keeps exercise numbers and joins wrapped sentences", () => {
  const exercises = parsePrompts("**5.** Because I didn't have money yesterday,\r\nI couldn't buy bread.\r\n**6.** Since my friend needs milk, I will buy milk tomorrow.");
  assert.deepEqual(exercises.map(({ number, prompt }) => ({ number, prompt })), [
    { number: 5, prompt: "Because I didn't have money yesterday, I couldn't buy bread." },
    { number: 6, prompt: "Since my friend needs milk, I will buy milk tomorrow." },
  ]);
  assert.deepEqual(parsePrompts("5\\. First\n6) Second").map(e => e.number), [5, 6]);
  assert.deepEqual(parsePrompts("I need money.\n\nThis bread is cheap.").map(e => e.number), [1, 2]);
  assert.throws(() => parsePrompts("1. First\n1. Second"), /appears twice/);
  assert.throws(() => parsePrompts("  "), /Enter a sentence/);
  assert.throws(() => parsePrompts("5. "), /Enter a sentence/);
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

test("review parts expose every condition in a multi-sentence prompt without changing its text", () => {
  const prompt = "Tomorrow morning, I have to take the bus. Before taking the bus, I want to buy vegetables at the market. If my friend needs eggs, I'm planning to buy eggs at that store after meeting my friend.";
  const parts = splitPromptParts(prompt);
  assert.deepEqual(parts.map(part => part.trim()), [
    "Tomorrow morning,",
    "I have to take the bus.",
    "Before taking the bus,",
    "I want to buy vegetables at the market.",
    "If my friend needs eggs,",
    "I'm planning to buy eggs at that store after meeting my friend.",
  ]);
  assert.equal(parts.join(""), prompt);
});

test("review parts keep numbers, quotes, repeated punctuation and unpunctuated endings readable", () => {
  for (const [prompt, expected] of [
    ["It costs 3.50, not 1,000.25. Bring cash", ["It costs 3.50,", "not 1,000.25.", "Bring cash"]],
    ['She said, “Really?!” Then left...', ['She said,', '“Really?!”', 'Then left...']],
    ["First， second。 Third！ Last？", ["First，", "second。", "Third！", "Last？"]],
    ["No punctuation", ["No punctuation"]],
    ["", []],
  ] as const) {
    const parts = splitPromptParts(prompt);
    assert.deepEqual(parts.map(part => part.trim()), expected);
    assert.equal(parts.join(""), prompt);
  }
});

test("only explicit valid checks survive normalization; Korean punctuation never checks a part", () => {
  const prompt = "If my friend needs eggs, I will buy eggs.";
  const answer = "제 친구가 계란이 필요하면 계란을 살 거예요.";
  assert.deepEqual(normalizePractice({ exercises: [{ number: 1, prompt, answer }] }).exercises[0].checkedParts, undefined);
  const sheet = normalizePractice({ exercises: [
    { number: 1, prompt, answer, checkedParts: [1, 1, -1, 0.5, 2, "0", null, 0] },
    { number: 2, prompt, answer: "  ", checkedParts: [0, 1] },
    { number: 3, prompt, answer, checkedParts: "0" },
  ] });
  assert.deepEqual(sheet.exercises.map(exercise => exercise.checkedParts), [[1, 0], undefined, undefined]);
});

test("lesson edits preserve checks only for unchanged numbered prompts", () => {
  const previous = parsePrompts("1. If it rains, take the bus.\n2. Bring eggs.");
  previous[0].answer = "비가 오면 버스를 타세요.";
  previous[0].checkedParts = [0, 1];
  previous[1].answer = "계란을 가져오세요.";
  previous[1].checkedParts = [0];
  const updated = keepPracticeAnswers(parsePrompts("1. If it rains, take the bus.\n2. Bring bread.\n3. Bring eggs."), previous);
  assert.deepEqual(updated.map(exercise => exercise.checkedParts), [[0, 1], undefined, undefined]);
  assert.deepEqual(updated.map(exercise => exercise.answer), [previous[0].answer, "", ""]);
  updated[0].checkedParts!.pop();
  assert.deepEqual(previous[0].checkedParts, [0, 1]);
});
