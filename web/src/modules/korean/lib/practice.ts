export type Exercise = { number: number; prompt: string; answer: string };
export type PracticeSheet = { exercises: Exercise[] };

export const starterPrompts = `5. Because I didn't have money yesterday, I couldn't buy bread.
6. Since my friend needs milk, I will buy milk tomorrow.
7. Before going to the market, I want to buy coffee at a store.
8. This store's bread is cheaper than that store's bread.`;

/** Accept pasted numbered lists (including Markdown) and one sentence per line. */
export function parsePrompts(source: string): Exercise[] {
  const lines = source.split(/\r?\n/).map(line => line
    .trim().replace(/\\$/, "").replace(/^[-*]\s+/, "")
    .replace(/\*\*/g, "").replace(/\\([.)])/g, "$1").trim()).filter(Boolean);
  const numbered = /^(\d+)\s*[.)]\s*(.*)$/;
  const hasNumbers = lines.some(line => numbered.test(line));
  const exercises: Exercise[] = [];
  for (const line of lines) {
    const match = line.match(numbered);
    if (match) {
      const number = Number(match[1]);
      if (!Number.isSafeInteger(number) || number < 1) throw new Error("Дасгал хийхдээ эерэг бүтэн тоонуудыг ашигла.");
      if (exercises.some(exercise => exercise.number === number)) throw new Error(`Зургалт хийх ${number} хоёр удаа гарч ирдэг. Шүүлийг бүр өөрийн гэсэн дугаартай болго.`);
      exercises.push({ number, prompt: match[2].trim(), answer: "" });
    } else if (hasNumbers && exercises.length) {
      exercises[exercises.length - 1].prompt += ` ${line}`;
    } else if (!hasNumbers) {
      exercises.push({ number: exercises.length + 1, prompt: line, answer: "" });
    } else {
      throw new Error("Саналгаа эхний дасгалын дугаартай эхлүүлээрэй эсвэл нэг шугамаар дугааргүй нэг өгүүлбэрийг ашигла.");
    }
  }
  if (!exercises.length || exercises.some(exercise => !exercise.prompt)) throw new Error("Дадлага бүрт өгүүлбэрийг оруулна уу.");
  return exercises;
}

export function defaultPractice(): PracticeSheet {
  return { exercises: parsePrompts(starterPrompts) };
}

export function normalizePractice(raw: unknown): PracticeSheet {
  if (!raw || typeof raw !== "object" || !("exercises" in raw) || !Array.isArray(raw.exercises)) return defaultPractice();
  const seen = new Set<number>();
  return { exercises: raw.exercises.flatMap((value: unknown): Exercise[] => {
    if (!value || typeof value !== "object") return [];
    const exercise = value as Partial<Exercise>;
    const number = exercise.number;
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || seen.has(number) || typeof exercise.prompt !== "string" || !exercise.prompt.trim()) return [];
    seen.add(number);
    const answer = typeof exercise.answer === "string" ? exercise.answer : "";
    return [{ number, prompt: exercise.prompt, answer }];
  }) };
}

export function keepPracticeAnswers(exercises: Exercise[], previous: Exercise[]): Exercise[] {
  return exercises.map(exercise => {
    const old = previous.find(old => old.number === exercise.number && old.prompt === exercise.prompt);
    return { ...exercise, answer: old?.answer ?? "" };
  });
}

export function formatAnswers(exercises: Exercise[], separator = " "): string {
  return exercises.flatMap(exercise => {
    const answer = exercise.answer.replace(/\s+/g, " ").trim();
    return answer ? [`${exercise.number}. ${answer}`] : [];
  }).join(separator);
}

const hasWords = /[\p{L}\p{N}]/u;
const digit = /\p{Nd}/u;

function splitAtPeriods(text: string) {
  const completed: string[] = [];
  let offset = 0;
  for (const match of text.matchAll(/[.。．]+["'”’»)\]}]*/gu)) {
    if (match[0].length === 1 && digit.test(text[match.index - 1] ?? "") && digit.test(text[match.index + 1] ?? "")) continue;
    const end = match.index + match[0].length;
    const sentence = text.slice(offset, end);
    if (!hasWords.test(sentence)) continue;
    completed.push(sentence);
    offset = end;
  }
  return { completed, tail: text.slice(offset) };
}

export function splitPromptSentences(prompt: string): string[] {
  const { completed, tail } = splitAtPeriods(prompt);
  if (hasWords.test(tail) || (!completed.length && tail)) completed.push(tail);
  else if (completed.length) completed[completed.length - 1] += tail;
  return completed;
}

export function countCompletedSentences(answer: string): number {
  return splitAtPeriods(answer).completed.length;
}
