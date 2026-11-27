export type HeaterSchedule = {
  mode: "daily" | "repeat";
  periods: { start: string; end: string }[];
  updatedAt: string;
  enabled: boolean;
  startsAt: string | null;
  intervalMinutes: number;
  onMinutes: number;
};
export function defaultSchedule(): HeaterSchedule {
  return { mode: "daily", periods: [], updatedAt: "", enabled: true, startsAt: null, intervalMinutes: 180, onMinutes: 30 };
}
export function normalizeSchedule(raw: unknown): HeaterSchedule {
  const fallback = defaultSchedule();
  if (!raw || typeof raw !== "object") return fallback;
  const value = raw as Partial<HeaterSchedule>;
  const interval = Number.isInteger(value.intervalMinutes) && value.intervalMinutes! >= 2 && value.intervalMinutes! <= 10080 ? value.intervalMinutes! : 180;
  return {
    mode: value.mode === "repeat" ? "repeat" : "daily",
    periods: Array.isArray(value.periods) ? value.periods.filter(p => p && validTime(p.start) && validTime(p.end) && p.start !== p.end).map(p => ({ start: p.start, end: p.end })) : [],
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
    enabled: typeof value.enabled === "boolean" ? value.enabled : true,
    startsAt: typeof value.startsAt === "string" && Number.isFinite(Date.parse(value.startsAt)) ? value.startsAt : null,
    intervalMinutes: interval,
    onMinutes: Number.isInteger(value.onMinutes) && value.onMinutes! > 0 && value.onMinutes! < interval ? value.onMinutes! : Math.min(30, interval - 1),
  };
}
export function heaterStatus(schedule: HeaterSchedule, now = Date.now()) {
  if (!schedule.enabled) return { on: false, label: "Халаагуурын хуваарь түр зогссон", nextAt: null };
  if (schedule.mode === "daily") return dailyStatus(schedule, now);
  if (!schedule.startsAt) return { on: false, label: "Халаагуурын эхлэх цагийг тохируулна уу", nextAt: null };
  const start = Date.parse(schedule.startsAt);
  const interval = schedule.intervalMinutes * 60000;
  const duration = schedule.onMinutes * 60000;
  const elapsed = now - start;
  const phase = elapsed < 0 ? -1 : elapsed % interval;
  const on = phase >= 0 && phase < duration;
  const nextAt = elapsed < 0 ? start : now + (on ? duration - phase : interval - phase);
  return { on, nextAt, label: on ? "Халаагуур асаалттай" : `${Math.ceil((nextAt - now) / 60000)} минутын дараа халаагуур асна` };
}

const validTime = (value: unknown): value is string => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const HEATER_TIME_ZONE = "Asia/Ulaanbaatar";
const dayTimeFormatter = new Intl.DateTimeFormat("en-GB", { timeZone: HEATER_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function heaterDayStart(now: number) {
  const minute = minuteOf(dayTimeFormatter.format(new Date(now)));
  return Math.floor(now / 60000) * 60000 - minute * 60000;
}

export type HeaterDayPeriod = { start: number; end: number; on: boolean };

/** Scheduled minutes in one Ulaanbaatar calendar day, including every OFF gap. */
export function heaterDaySummary(schedule: HeaterSchedule, now = Date.now()) {
  const dayStart = heaterDayStart(now);
  const ranges: { start: number; end: number }[] = [];
  if (schedule.mode === "daily") {
    const periods = schedule.periods.filter(p => validTime(p.start) && validTime(p.end) && p.start !== p.end);
    if (!periods.length) return null;
    if (schedule.enabled) {
      for (const period of periods) {
        const start = minuteOf(period.start), end = minuteOf(period.end);
        if (start < end) ranges.push({ start, end });
        else {
          if (end > 0) ranges.push({ start: 0, end });
          ranges.push({ start, end: 1440 });
        }
      }
    }
  } else {
    const start = schedule.startsAt ? Date.parse(schedule.startsAt) : NaN;
    if (!Number.isFinite(start) || !Number.isInteger(schedule.intervalMinutes) || schedule.intervalMinutes < 2 || schedule.intervalMinutes > 10080 || !Number.isInteger(schedule.onMinutes) || schedule.onMinutes < 1 || schedule.onMinutes >= schedule.intervalMinutes) return null;
    if (schedule.enabled) {
      const interval = schedule.intervalMinutes * 60000;
      const duration = schedule.onMinutes * 60000;
      const first = start + Math.max(0, Math.floor((dayStart - start) / interval)) * interval;
      for (let at = first; at < dayStart + 1440 * 60000; at += interval) {
        const end = Math.min(1440, (at + duration - dayStart) / 60000);
        if (end > 0) ranges.push({ start: Math.max(0, (at - dayStart) / 60000), end });
      }
    }
  }

  // Merge overlapping and touching ON ranges before totaling or finding gaps.
  ranges.sort((a, b) => a.start - b.start);
  const merged: typeof ranges = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  const periods: HeaterDayPeriod[] = [];
  let end = 0, onMinutes = 0;
  for (const range of merged) {
    if (range.start > end) periods.push({ start: end, end: range.start, on: false });
    periods.push({ ...range, on: true });
    onMinutes += range.end - range.start;
    end = range.end;
  }
  if (end < 1440) periods.push({ start: end, end: 1440, on: false });
  return { dayStart, onMinutes, offMinutes: 1440 - onMinutes, periods };
}

function dailyStatus(schedule: HeaterSchedule, now: number) {
  if (!schedule.periods.length) return { on: false, label: "Халаагуур асах цагийн мужийг тохируулна уу", nextAt: null };
  const current = minuteOf(dayTimeFormatter.format(new Date(now)));
  const periods = schedule.periods.map(p => ({ start: minuteOf(p.start), end: minuteOf(p.end) }));
  const isOn = (minute: number) => periods.some(p => p.start < p.end ? minute >= p.start && minute < p.end : minute >= p.start || minute < p.end);
  const on = isOn(current);
  // Ulaanbaatar has no daylight-saving changes. Ranges repeat each local day.
  let minutes = 1;
  while (minutes <= 1440 && isOn((current + minutes) % 1440) === on) minutes++;
  const nextAt = minutes > 1440 ? null : Math.floor(now / 60000) * 60000 + minutes * 60000;
  return { on, nextAt, label: on ? "Халаагуур асаалттай" : nextAt === null ? "Халаагуур унтарсан" : `${Math.ceil((nextAt - now) / 60000)} минутын дараа халаагуур асна` };
}
