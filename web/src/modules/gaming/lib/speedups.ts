import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";

export const PRIMARY_SPEEDUP_TYPES = [
  { id: "training", label: "Цэрэг сургах" },
  { id: "healing", label: "Эмчилгээ" },
  { id: "universal", label: "Бүх нийтийн" },
] as const;

export const SECONDARY_SPEEDUP_TYPES = [
  { id: "building", label: "Барилга" },
  { id: "research", label: "Судалгаа" },
] as const;

export const SPEEDUP_TYPES = [...PRIMARY_SPEEDUP_TYPES, ...SECONDARY_SPEEDUP_TYPES] as const;

export type SpeedupType = typeof SPEEDUP_TYPES[number]["id"];
export type SpeedupAmounts = Record<SpeedupType, number>;
export type SpeedupSnapshot = {
  id: string;
  capturedAt: number;
  minutes: SpeedupAmounts;
  /** Exclude the change into this snapshot from gains; use its stock for the next change. */
  spending?: boolean;
};

/** Missing or invalid values stay missing; they must never become zero stock. */
export function parseSpeedupMinutes(value: string): number | null {
  const text = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
  const minutes = Number(text.replaceAll(",", ""));
  return Number.isSafeInteger(minutes) && minutes >= 0 ? minutes : null;
}

function ocrMinutes(value: string): number | null {
  // The RoK totals screen expresses durations in minutes, including its bare
  // “Speedup” row. Accept grouped thousands, but never guess decimal values.
  const text = value.trim().replace(/\s*[mM]\s*$/, "").trim();
  const normalized = /^\d{1,3}(?:[ .’'\u00a0]\d{3})+$/.test(text)
    ? text.replace(/[ .’'\u00a0]/g, "") : text;
  return parseSpeedupMinutes(normalized);
}

export function parseSpeedupText(text: string): Partial<SpeedupAmounts> {
  const values: Partial<SpeedupAmounts> = {};
  const ambiguous = new Set<SpeedupType>();
  let pending: SpeedupType | undefined;
  for (const line of text.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    const label = /\b(?:(building|research|training|healing|universal|general)\s+)?speed\s*ups?\b/i.exec(line);
    let amount: string;
    if (label) {
      // Don't turn an unrecognized category (e.g. “Forging Speedup”) into
      // universal. Leading icon noise is fine, leading words are not.
      if (!label[1] && /[a-z]/i.test(line.slice(0, label.index))) { pending = undefined; continue; }
      const category = label[1]?.toLowerCase();
      pending = category === "general" || !category ? "universal" : category as SpeedupType;
      amount = line.slice(label.index + label[0].length).trim();
      if (!amount) continue;
    } else {
      if (!pending) continue;
      amount = line;
    }
    const minutes = ocrMinutes(amount);
    if (minutes !== null && pending && !ambiguous.has(pending)) {
      if (values[pending] !== undefined && values[pending] !== minutes) {
        delete values[pending];
        ambiguous.add(pending);
      } else values[pending] = minutes;
    }
    pending = undefined;
  }
  return values;
}

export function normalizeSpeedupSnapshots(raw: unknown): SpeedupSnapshot[] {
  const snapshots: SpeedupSnapshot[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.id !== "string" || !entry.id || seen.has(entry.id) ||
      typeof entry.capturedAt !== "number" || entry.capturedAt < 0 ||
      !Number.isFinite(new Date(entry.capturedAt).getTime()) || !entry.minutes ||
      !SPEEDUP_TYPES.every(({ id }) => Number.isSafeInteger(entry.minutes[id]) && entry.minutes[id] >= 0)) continue;
    seen.add(entry.id);
    snapshots.push({ id: entry.id, capturedAt: entry.capturedAt,
      minutes: Object.fromEntries(SPEEDUP_TYPES.map(({ id }) => [id, entry.minutes[id]])) as SpeedupAmounts,
      ...(entry.spending === true ? { spending: true } : {}) });
  }
  return snapshots.sort((a, b) => b.capturedAt - a.capturedAt);
}

export type SpeedupDay = {
  date: string;
  stock: number;
  change: number;
  daysSincePrevious: number;
  gained: number;
  average: number | null;
  baseline: boolean;
};

/** Accumulate changes between snapshots, excluding changes into spending checkpoints.
 * Then group by date so same-day gains survive spending. Rates include calendar gaps. */
export function speedupDailyStats(snapshots: SpeedupSnapshot[], category: SpeedupType, timeZone = DEFAULT_TIME_ZONE): SpeedupDay[] {
  if (!snapshots.length) return [];
  const ordered = [...snapshots].reverse().sort((a, b) => a.capturedAt - b.capturedAt);
  const stock = (snapshot: SpeedupSnapshot) => snapshot.minutes[category];
  const baseline = ordered[0];
  const baselineDate = calendarDateInTimeZone(timeZone, new Date(baseline.capturedAt));
  const latestByDate = new Map<string, { stock: number; gained: number }>();
  let previousStock = stock(baseline);
  let gained = 0;
  for (const snapshot of ordered) {
    const current = stock(snapshot);
    if (!snapshot.spending) gained += current - previousStock;
    previousStock = current;
    latestByDate.set(calendarDateInTimeZone(timeZone, new Date(snapshot.capturedAt)), { stock: current, gained });
  }
  let previousDate = baselineDate;
  let previousGain = 0;
  return [...latestByDate].map(([date, day]) => {
    const days = (Date.parse(date) - Date.parse(baselineDate)) / 86_400_000;
    const daysSincePrevious = (Date.parse(date) - Date.parse(previousDate)) / 86_400_000;
    const result: SpeedupDay = { date, stock: day.stock, change: day.gained - previousGain, daysSincePrevious,
      gained: day.gained, average: days ? day.gained / days : null,
      baseline: date === baselineDate };
    previousDate = date;
    previousGain = day.gained;
    return result;
  }).reverse();
}

export function speedupDuration(minutes: number): string {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  const remaining = minutes % 60;
  return [days ? `${days.toLocaleString()}d` : "", hours ? `${hours}h` : "", remaining || !minutes ? `${remaining}m` : ""].filter(Boolean).join(" ");
}

