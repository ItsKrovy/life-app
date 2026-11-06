import { calendarDateInTimeZone } from "../timezone";

export type DateRange = { start: string; endExclusive: string };
export type ReportPeriod = {
  kind: "scheduled" | "manual";
  timezone: string;
  start: string;
  endExclusive: string;
  cutoff: string;
  completed: DateRange;
  previous: DateRange;
  month: DateRange | null;
  comparisonPolicy: "ordinal-weekday";
};

/** Calendar arithmetic intentionally uses date labels, never elapsed UTC hours. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function ordinalWeekdayLastMonth(start: string): DateRange | null {
  const d = new Date(`${start}T12:00:00Z`);
  const ordinal = Math.floor((d.getUTCDate() - 1) / 7);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1, 12));
  const month = first.getUTCMonth();
  first.setUTCDate(1 + (d.getUTCDay() - first.getUTCDay() + 7) % 7 + ordinal * 7);
  if (first.getUTCMonth() !== month) return null;
  const target = first.toISOString().slice(0, 10);
  return { start: target, endExclusive: shiftDate(target, 7) };
}

export function latestCompletedWeek(instant: Date, timezone: string): string {
  const today = calendarDateInTimeZone(timezone, instant);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return shiftDate(today, -((weekday + 6) % 7) - 7);
}

export function reportPeriod(kind: ReportPeriod["kind"], instant: Date, timezone: string, scheduledStart?: string): ReportPeriod {
  const today = calendarDateInTimeZone(timezone, instant);
  const start = kind === "manual" ? shiftDate(today, -7) : scheduledStart ?? latestCompletedWeek(instant, timezone);
  const completed = { start, endExclusive: shiftDate(start, 7) };
  return {
    kind, timezone, start,
    endExclusive: kind === "manual" ? shiftDate(today, 1) : completed.endExclusive,
    cutoff: instant.toISOString(), completed,
    previous: { start: shiftDate(start, -7), endExclusive: start },
    month: ordinalWeekdayLastMonth(start), comparisonPolicy: "ordinal-weekday",
  };
}

export function contains(range: DateRange, date: string): boolean {
  return date >= range.start && date < range.endExclusive;
}
