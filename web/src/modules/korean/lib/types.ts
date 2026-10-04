export const MODEL_CHOICES = [
  { id: "gpt-6-luna", label: "GPT-6 Luna" },
  { id: "gpt-6-sol", label: "GPT-6 Sol" },
  { id: "gpt-6-astra", label: "GPT-6 Astra" },
] as const;
export type ModelId = typeof MODEL_CHOICES[number]["id"];
export type Kind = "daily" | "weekly" | "quiz" | "review";
export type Settings = {
  timezone: string; pendingTimezone: string | null; timezoneEffectiveAt: string | null;
  model: ModelId; romanization: boolean; dailyTime: string; weeklyTime: string;
  openingDay: number; pendingOpeningDay: number | null; openingEffectiveAt: string | null;
  reminders: boolean; reminderDeviceId: string | null; quietStart: string; quietEnd: string; dailyTokenBudget: number;
};
export const DEFAULT_SETTINGS: Settings = {
  timezone: "Asia/Ulaanbaatar", pendingTimezone: null, timezoneEffectiveAt: null,
  model: "gpt-6-luna", romanization: false, dailyTime: "19:00", weeklyTime: "19:00",
  openingDay: 7, pendingOpeningDay: null, openingEffectiveAt: null,
  reminders: false, reminderDeviceId: null, quietStart: "22:00", quietEnd: "08:00", dailyTokenBudget: 60000,
};
export type Word = { id: string; hangul: string; meaning: string; romanization: string; explanation: string; example: string; translation: string };
export type Concept = { id: string; title: string; explanation: string };
export type Question = { id: string; type: string; prompt: string; hint: string; materialIds: string[]; maxPoints: number };
export type Feedback = { questionId: string; response: string; corrected: string; explanation: string; suggestion: string; points: number; maxPoints: number; flawed: boolean; assisted: boolean; independentCorrect: boolean };
export type Draft = { answers: Record<string, string>; revision: number };
export type Activity = {
  id: string; kind: Kind; periodKey: string; timezone: string; opensAt: string; expiresAt: string;
  status: string; model: ModelId; revision: number; words: Word[]; concepts: Concept[];
  questions: Question[]; scope: string[]; note: string; draft: Draft; feedback: Feedback[];
  revealed: Record<string, string>; completedAt: string | null; sealedAt: string | null;
  points: number | null; maximumPoints: number | null; percentage: number | null; grade: string | null;
  strengths: string; mistakes: string; reviewPlan: string; readOnly: boolean; job: JobStatus | null;
};
export type JobStatus = { id: string; status: string; error: string | null; retryAt: string | null; model: ModelId; attempts: number };
export type Dashboard = {
  ownerId: string; generation: number; catalog: { id: string; hangul: string; meaning: string }[]; settings: Settings; dateKey: string; weekKey: string;
  daily: Activity | null; weekly: Activity | null; weeklyAvailable: boolean; weeklyOpensAt: string;
  introducedCount: number; completedLessons: number; usage: number; budget: number;
  nextDailyReminder: string; nextWeeklyReminder: string; serverTime: string;
};
export type KoreanResult = { ok: true; dashboard?: Dashboard; activity?: Activity; history?: Activity[]; export?: string } |
  { ok: false; error: string; code: string; status: number };
export type Operation = {
  action: "dashboard" | "start" | "activity" | "draft" | "answer" | "hint" | "reveal" | "finish" | "seal" | "retry" | "history" | "settings" | "export" | "delete" | "import" | "receipt";
  activityId?: string; kind?: Kind; revision?: number; questionId?: string; answer?: string;
  answers?: Record<string, string>; key?: string; model?: ModelId; settings?: Partial<Settings>;
  materialIds?: string[]; confirm?: boolean; deviceId?: string; reminderKey?: string;
};
