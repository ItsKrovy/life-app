import test from "node:test";
import assert from "node:assert/strict";
import { formatAnswers, keepPracticeAnswers, normalizePractice, parsePrompts, starterPrompts } from "./practice";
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

test("older grades gain starter prompts and saved practice survives grade normalization", () => {
  const legacy = normalizeGrades({ updatedAt: "2026-10-27", grades: [{ week: "2026-10-26", score: 18, total: 20, notes: "" }] });
  assert.equal(legacy.grades[0].score, 18);
  assert.deepEqual(legacy.practice.exercises.map(e => e.number), [5, 6, 7, 8]);
  legacy.practice.exercises[0].answer = "한글 입력 중";
  assert.deepEqual(normalizeGrades(JSON.parse(JSON.stringify(legacy))), legacy);
  assert.deepEqual(normalizePractice({ exercises: [null, { number: 1, prompt: "Valid", answer: "답" }, { number: 1, prompt: "Duplicate" }, { number: -1, prompt: "Invalid" }] }).exercises, [{ number: 1, prompt: "Valid", answer: "답" }]);
});
