import type { Settings } from "./types";

export function validTimezone(zone: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }).format(); return true; } catch { return false; }
}
export function civilDate(zone: string, instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  return ["year", "month", "day"].map(k => parts.find(p => p.type === k)!.value).join("-");
}
export function addDays(date: string, days: number): string {
  const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
export function monday(date: string): string {
  const day = new Date(date + "T12:00:00Z").getUTCDay(); return addDays(date, -((day + 6) % 7));
}
/** Earliest real instant at/after this civil time. Handles DST gaps and chooses the first fold. */
export function zonedInstant(date: string, time: string, zone: string): Date {
  const target = Date.parse(`${date}T${time}:00Z`);
  const fmt = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const civil = (n: number) => fmt.format(new Date(n)).replace(" ", "T");
  const wanted = `${date}T${time}`;
  // Scan in minutes over all possible IANA offsets; calendar boundaries are infrequent.
  for (let n = target - 15 * 3600000; n <= target + 15 * 3600000; n += 60000) {
    if (civil(n) >= wanted) return new Date(n);
  }
  throw new Error("Unable to resolve calendar boundary");
}
export function periods(settings: Settings, now: Date) {
  const dateKey = civilDate(settings.timezone, now); const weekKey = monday(dateKey);
  return {
    dateKey, weekKey,
    dailyOpens: zonedInstant(dateKey, "00:00", settings.timezone),
    dailyExpires: zonedInstant(addDays(dateKey, 1), "00:00", settings.timezone),
    weeklyOpens: zonedInstant(addDays(weekKey, settings.openingDay - 1), "00:00", settings.timezone),
    weeklyExpires: zonedInstant(addDays(weekKey, 7), "00:00", settings.timezone),
  };
}
export function applyPending(settings: Settings, now: Date): Settings {
  const s = { ...settings };
  if (s.timezoneEffectiveAt && now >= new Date(s.timezoneEffectiveAt)) {
    s.timezone = s.pendingTimezone!; s.pendingTimezone = null; s.timezoneEffectiveAt = null;
  }
  if (s.openingEffectiveAt && now >= new Date(s.openingEffectiveAt)) {
    s.openingDay = s.pendingOpeningDay!; s.pendingOpeningDay = null; s.openingEffectiveAt = null;
  }
  return s;
}
export function reminderInstant(settings: Settings, kind: "daily" | "weekly", now: Date): Date {
  const p = periods(settings, now);
  let date = kind === "daily" ? p.dateKey : addDays(p.weekKey, settings.openingDay - 1);
  const time = kind === "daily" ? settings.dailyTime : settings.weeklyTime;
  let result = zonedInstant(date, time, settings.timezone);
  if (result <= now) { date = addDays(date, kind === "daily" ? 1 : 7); result = zonedInstant(date, time, settings.timezone); }
  const windowWeek=monday(date);
  if (settings.quietStart !== settings.quietEnd) {
    const quiet = settings.quietStart < settings.quietEnd ? time >= settings.quietStart && time < settings.quietEnd : time >= settings.quietStart || time < settings.quietEnd;
    if (quiet) {
      if (settings.quietStart > settings.quietEnd && time >= settings.quietStart) date = addDays(date, 1);
      result = zonedInstant(date, settings.quietEnd, settings.timezone);
    }
  }
  if(kind==="weekly" && civilDate(settings.timezone,result)>=addDays(windowWeek,7)) {
    // A Sunday night moved into Monday is outside exam availability. Defer into
    // the next opening window at the quiet-hours end, never deliver an expired exam.
    const nextOpening=addDays(windowWeek,7+settings.openingDay-1);
    result=zonedInstant(nextOpening,settings.quietEnd,settings.timezone);
  }
  return result;
}
export function grade(points: number, maximum: number): { percentage: number; grade: string } {
  if (!(maximum > 0) || points < 0 || points > maximum) throw new Error("Invalid score");
  const percentage = 100 * points / maximum;
  const boundaries: [number, string][] = [[97,"A+"],[93,"A"],[90,"A−"],[87,"B+"],[83,"B"],[80,"B−"],[77,"C+"],[73,"C"],[70,"C−"],[67,"D+"],[63,"D"]];
  return { percentage, grade: boundaries.find(([n]) => percentage >= n)?.[1] ?? "D−" };
}
