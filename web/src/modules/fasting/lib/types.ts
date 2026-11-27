export const FASTING_PATH = "fasting/data.json";
export type CheckIn = {
  id: string;
  at: string;
  hunger?: number;
  energy?: number;
  mood?: string;
};
export type FastingSession = {
  id: string;
  startedAt: string;
  plannedDurationSeconds: number | null;
  endedAt: string | null;
  startTimeZone: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  note: string;
  checkIns: CheckIn[];
  remindersMuted: boolean;
};
export type FastingSettings = {
  goalReminder: boolean;
  milestoneReminders: boolean;
  checkInReminders: boolean;
  quietStart: string;
  quietEnd: string;
  defaultDurationSeconds: number | null;
  lockScreenDetails: boolean;
};
export type FastingData = {
  version: 1;
  updatedAt: string;
  sessions: FastingSession[];
  settings: FastingSettings;
  futureReminder: { id: string; at: string } | null;
};
export const emptyFasting = (): FastingData => ({
  version: 1,
  updatedAt: "1970-01-01T00:00:00.000Z",
  sessions: [],
  settings: {
    goalReminder: true,
    milestoneReminders: false,
    checkInReminders: false,
    quietStart: "22:00",
    quietEnd: "08:00",
    defaultDurationSeconds: null,
    lockScreenDetails: false,
  },
  futureReminder: null,
});
const instant = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(s) &&
  Number.isFinite(Date.parse(s));
const id = (s: unknown): s is string =>
  typeof s === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(s);
const duration = (s: unknown): s is number =>
  typeof s === "number" && Number.isSafeInteger(s) && s > 0 && s <= 315_360_000;
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export function validateFasting(raw: unknown, now = Date.now()): FastingData {
  requireValue(raw && typeof raw === "object", "Саналгүй оройн бичиг баримт.");
  const d = raw as FastingData;
  requireValue(
    d.version === 1 &&
      instant(d.updatedAt) &&
      Array.isArray(d.sessions) &&
      d.sessions.length <= 2000,
    "Бэлчээрийн өгөгдлийг дэмжихгүй.",
  );
  const ids = new Set<string>();
  for (const s of d.sessions) {
    requireValue(
      s && id(s.id) && !ids.has(s.id),
      "Санал ID хүчингүй эсвэл давтагдсан.",
    );
    ids.add(s.id);
    requireValue(
      instant(s.startedAt) &&
        Date.parse(s.startedAt) <= now &&
        (s.plannedDurationSeconds === null ||
          duration(s.plannedDurationSeconds)),
      "Өнгөрсөн хугацаанд хүчин төгөлдөр эхлэл, эерэг хугацаа эсвэл Марафон сонгоно уу.",
    );
    requireValue(
      s.plannedDurationSeconds === null ||
        Number.isFinite(
          new Date(
            Date.parse(s.startedAt) + s.plannedDurationSeconds * 1000,
          ).getTime(),
        ),
      "Зорилгосон төгсгөл хүчингүй.",
    );
    requireValue(
      s.endedAt === null ||
        (instant(s.endedAt) &&
          Date.parse(s.endedAt) > Date.parse(s.startedAt) &&
          Date.parse(s.endedAt) <= now),
      "Дуусах цаг нь эхлэх цагаас хойш байх ёстой. Ирээдүйн цаг оруулах боломжгүй.",
    );
    requireValue(
      instant(s.createdAt) &&
        instant(s.updatedAt) &&
        (s.deletedAt === null || instant(s.deletedAt)),
      "Сессийн хүчингүй хугацааны тамга.",
    );
    requireValue(typeof s.startTimeZone === "string", "Цагийн бүсийг сонгоно уу.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: s.startTimeZone }).format();
    } catch {
      throw new Error("Цагийн бүс хүчингүй болсон.");
    }
    requireValue(
      typeof s.note === "string" &&
        s.note.length <= 10000 &&
        typeof s.remindersMuted === "boolean",
      "Ашиглагдаагүй тэмдэглэл эсвэл сануулга.",
    );
    requireValue(
      Array.isArray(s.checkIns) && s.checkIns.length <= 2000,
      "Хэтэрхий олон бүртгэл.",
    );
    const checks = new Set<string>();
    for (const c of s.checkIns) {
      requireValue(
        c &&
          id(c.id) &&
          !checks.has(c.id) &&
          instant(c.at) &&
          Date.parse(c.at) >= Date.parse(s.startedAt) &&
          Date.parse(c.at) <= now &&
          (!s.endedAt || Date.parse(c.at) <= Date.parse(s.endedAt)),
        "Санах хугацаа хүчингүй болсон.",
      );
      checks.add(c.id);
      for (const score of [c.hunger, c.energy])
        requireValue(
          score === undefined ||
            (Number.isInteger(score) && score >= 1 && score <= 5),
          "Бүртгэлийн оноо 1-ээс 5 хүртэл байх ёстой.",
        );
      requireValue(
        c.mood === undefined ||
          (typeof c.mood === "string" && c.mood.length <= 100),
        "Боломжгүй сэтгэл хөдлөл.",
      );
    }
  }
  const live = d.sessions
    .filter((s) => !s.deletedAt)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  requireValue(
    live.filter((s) => !s.endedAt).length <= 1,
    "Мацаг аль хэдийн эхэлсэн байна. Одоогийн мацгийн бүртгэлээ нээнэ үү.",
  );
  for (let i = 1; i < live.length; i++)
    requireValue(
      live[i - 1].endedAt &&
        Date.parse(live[i - 1].endedAt!) <= Date.parse(live[i].startedAt),
      "Сессүүд давхарч болохгүй.",
    );
  const p = d.settings;
  requireValue(
    p &&
      [
        p.goalReminder,
        p.milestoneReminders,
        p.checkInReminders,
        p.lockScreenDetails,
      ].every((x) => typeof x === "boolean") &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(p.quietStart) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(p.quietEnd) &&
      (p.defaultDurationSeconds === null || duration(p.defaultDurationSeconds)),
    "Санах сануулга тохируулга хүчингүй болсон.",
  );
  requireValue(
    d.futureReminder === null ||
      (id(d.futureReminder.id) && instant(d.futureReminder.at)),
    "Зорилгосон сануулга хүчингүй болсон.",
  );
  requireValue(
    JSON.stringify(d).length < 850_000,
    "Өндөр хоолны түүх хэт том байна. Нэлээд сеанс нэмэхээс өмнө экспортлох.",
  );
  return d;
}
export function normalizeFasting(raw: unknown): FastingData {
  return raw == null
    ? emptyFasting()
    : validateFasting(raw, Number.MAX_SAFE_INTEGER);
}
export type FastingAction =
  | {
      action: "start";
      id: string;
      startedAt: string;
      plannedDurationSeconds: number | null;
      startTimeZone: string;
    }
  | {
      action: "update";
      id: string;
      startedAt?: string;
      plannedDurationSeconds?: number | null;
      endedAt?: string;
      remindersMuted?: boolean;
    }
  | { action: "end"; id: string; endedAt: string; note?: string }
  | { action: "note"; id: string; note: string }
  | { action: "check-in"; id: string; checkIn: CheckIn }
  | { action: "delete" | "restore"; id: string }
  | { action: "settings"; settings: FastingSettings }
  | { action: "plan"; reminder: FastingData["futureReminder"] };
export function applyFastingAction(
  previous: FastingData,
  change: FastingAction,
  at: string,
  now = Date.now(),
): FastingData {
  requireValue(instant(at) && Date.parse(at) <= now, "Ашиглалтын хүчингүй хугацаа.");
  const next: FastingData = structuredClone(previous);
  next.updatedAt = new Date(
    Math.max(Date.parse(at), Date.parse(previous.updatedAt) + 1),
  ).toISOString();
  if (change.action === "start") {
    requireValue(
      !next.sessions.some((s) => s.id === change.id),
      "Сессийн ID аль хэдийн бий.",
    );
    next.sessions.push({
      id: change.id,
      startedAt: change.startedAt,
      plannedDurationSeconds: change.plannedDurationSeconds,
      startTimeZone: change.startTimeZone,
      endedAt: null,
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
      note: "",
      checkIns: [],
      remindersMuted: false,
    });
    next.futureReminder = null;
  } else if (change.action === "settings") next.settings = change.settings;
  else if (change.action === "plan") next.futureReminder = change.reminder;
  else {
    const s = next.sessions.find((s) => s.id === change.id);
    requireValue(
      s && (!s.deletedAt || change.action === "restore"),
      "Сесс бэлэн биш байна. Эхлээд сэргээх.",
    );
    if (change.action === "end") {
      requireValue(!s.endedAt, "Энэ орой аль хэдийн дууссан.");
      s.endedAt = change.endedAt;
      if (change.note !== undefined) s.note = change.note;
    } else if (change.action === "update") {
      if (change.startedAt !== undefined) s.startedAt = change.startedAt;
      if (change.plannedDurationSeconds !== undefined)
        s.plannedDurationSeconds = change.plannedDurationSeconds;
      if (change.endedAt !== undefined) {
        requireValue(s.endedAt, "Ашигт хурдан бичлэг хийхэд End ашиглана.");
        s.endedAt = change.endedAt;
      }
      if (change.remindersMuted !== undefined)
        s.remindersMuted = change.remindersMuted;
    } else if (change.action === "note") s.note = change.note;
    else if (change.action === "check-in") {
      requireValue(
        !s.checkIns.some((c) => c.id === change.checkIn.id),
        "Ийм ID-тай явцын тэмдэглэл бүртгэгдсэн байна.",
      );
      s.checkIns.push(change.checkIn);
    } else if (change.action === "delete") s.deletedAt = at;
    else if (change.action === "restore") s.deletedAt = null;
    s.updatedAt = at;
  }
  return validateFasting(next, now);
}
/** Whole-copy reconciliation may not drop tombstones or silently reopen ended sessions. */
export function validateFastingTransition(
  previous: FastingData,
  next: FastingData,
) {
  for (const s of previous.sessions) {
    const n = next.sessions.find((n) => n.id === s.id);
    requireValue(
      n,
      "Устгасан бүртгэлийн тэмдэглэгээг хадгална уу. Түүхээс хасахдаа Устгах үйлдлийг ашиглана.",
    );
    requireValue(
      !s.endedAt || n.endedAt !== null,
      "Төгссөн оройг дахин нээх боломжгүй.",
    );
  }
}
export const activeSession = (d: FastingData) =>
  d.sessions.find((s) => !s.deletedAt && !s.endedAt);
export function timing(
  s: Pick<FastingSession, "startedAt" | "endedAt" | "plannedDurationSeconds">,
  now: number,
) {
  const elapsed = Math.max(
    0,
    ((s.endedAt ? Date.parse(s.endedAt) : now) - Date.parse(s.startedAt)) /
      1000,
  );
  return {
    elapsed,
    remaining:
      s.plannedDurationSeconds === null
        ? null
        : Math.max(0, s.plannedDurationSeconds - elapsed),
    progress:
      s.plannedDurationSeconds === null
        ? null
        : Math.min(1, elapsed / s.plannedDurationSeconds),
    goalReached:
      s.plannedDurationSeconds !== null && elapsed >= s.plannedDurationSeconds,
    plannedEnd:
      s.plannedDurationSeconds === null
        ? null
        : Date.parse(s.startedAt) + s.plannedDurationSeconds * 1000,
  };
}
export function plannedDurationLabel(seconds: number | null): string {
  return seconds === null
    ? "Марафон · хугацаагүй"
    : `${durationLabel(seconds)} · төлөвлөсөн`;
}
export function durationLabel(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60),
    h = Math.floor(m / 60),
    d = Math.floor(h / 24);
  return d
    ? `${d} хоног ${String(h % 24).padStart(2, "0")} цаг ${String(m % 60).padStart(2, "0")} мин`
    : `${String(h).padStart(2, "0")} цаг ${String(m % 60).padStart(2, "0")} мин`;
}
export function historyDate(s: FastingSession) {
  const parts = new Intl.DateTimeFormat("mn-MN", {
    timeZone: s.startTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(s.startedAt));
  return ["year", "month", "day"]
    .map((k) => parts.find((p) => p.type === k)!.value)
    .join("-");
}
export function inQuietHours(
  at: number,
  p: Pick<FastingSettings, "quietStart" | "quietEnd">,
) {
  const date = new Date(at),
    t = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return p.quietStart < p.quietEnd
    ? t >= p.quietStart && t < p.quietEnd
    : p.quietStart > p.quietEnd && (t >= p.quietStart || t < p.quietEnd);
}
