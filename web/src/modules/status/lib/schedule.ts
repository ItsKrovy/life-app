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
  if (!schedule.enabled) return { on: false, label: "Heater schedule paused", nextAt: null };
  if (schedule.mode === "daily") return dailyStatus(schedule, now);
  if (!schedule.startsAt) return { on: false, label: "Set heater start time", nextAt: null };
  const start = Date.parse(schedule.startsAt);
  const interval = schedule.intervalMinutes * 60000;
  const duration = schedule.onMinutes * 60000;
  const elapsed = now - start;
  const phase = elapsed < 0 ? -1 : elapsed % interval;
  const on = phase >= 0 && phase < duration;
  const nextAt = elapsed < 0 ? start : now + (on ? duration - phase : interval - phase);
  return { on, nextAt, label: on ? "Heater is on" : `Heater will be on in ${Math.ceil((nextAt - now) / 60000)}min` };
}

const validTime = (value: unknown): value is string => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const HEATER_TIME_ZONE = "Asia/Ulaanbaatar";
function dailyStatus(schedule: HeaterSchedule, now: number) {
  if (!schedule.periods.length) return { on: false, label: "Set heater time ranges", nextAt: null };
  const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: HEATER_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const current = minuteOf(formatter.format(new Date(now)));
  const periods = schedule.periods.map(p => ({ start: minuteOf(p.start), end: minuteOf(p.end) }));
  const isOn = (minute: number) => periods.some(p => p.start < p.end ? minute >= p.start && minute < p.end : minute >= p.start || minute < p.end);
  const on = isOn(current);
  // Ulaanbaatar has no daylight-saving changes. Ranges repeat each local day.
  let minutes = 1;
  while (minutes <= 1440 && isOn((current + minutes) % 1440) === on) minutes++;
  const nextAt = minutes > 1440 ? null : Math.floor(now / 60000) * 60000 + minutes * 60000;
  return { on, nextAt, label: on ? "Heater is on" : nextAt === null ? "Heater is off" : `Heater will be on in ${Math.ceil((nextAt - now) / 60000)}min` };
}
