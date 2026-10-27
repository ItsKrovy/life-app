import { defaultPractice, normalizePractice, type PracticeSheet } from "./practice";

export type Grade = { week: string; score: number; total: number; notes: string };
export type GradeData = { updatedAt: string; grades: Grade[]; practice: PracticeSheet };
export const defaultGrades = (): GradeData => ({ updatedAt: "", grades: [], practice: defaultPractice() });
export function weekStart(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Choose a valid date.");
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw new Error("Choose a valid date.");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0,10);
}
export function validateGrade(grade: Grade): Grade {
  const week = weekStart(grade.week);
  if (!Number.isFinite(grade.score) || !Number.isFinite(grade.total) || grade.total <= 0 || grade.score < 0 || grade.score > grade.total) throw new Error("Score must be between zero and the maximum score.");
  if (typeof grade.notes !== "string" || grade.notes.length > 2000) throw new Error("Notes must be under 2,000 characters.");
  return { ...grade, week, notes: grade.notes.trim() };
}
export function normalizeGrades(raw: unknown): GradeData {
  if (!raw || typeof raw !== "object") return defaultGrades();
  const data = raw as GradeData;
  const grades = new Map<string, Grade>();
  for (const value of Array.isArray(data.grades) ? data.grades : []) {
    try { const grade = validateGrade(value); grades.set(grade.week, grade); } catch { /* Ignore invalid stored entries. */ }
  }
  return { updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "", grades: [...grades.values()].sort((a,b) => b.week.localeCompare(a.week)), practice: normalizePractice(data.practice) };
}
