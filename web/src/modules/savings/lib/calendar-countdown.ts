const DAY_MS = 86_400_000;

export type CalendarDuration = {
  years: number;
  months: number;
  days: number;
};

export type CalendarCountdown =
  | { status: "missing"; targetDate: null }
  | { status: "reached"; targetDate: string; daysRemaining: 0; duration: CalendarDuration }
  | { status: "past"; targetDate: string; daysRemaining: 0; duration: CalendarDuration }
  | { status: "future"; targetDate: string; daysRemaining: number; duration: CalendarDuration };

type DateParts = { year: number; month: number; day: number };

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function createDate(year: number, month: number, day: number): DateParts {
  return { year, month, day: Math.min(day, daysInMonth(year, month)) };
}

function parseDate(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

function formatDate(date: DateParts): string {
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

function dayNumber(date: DateParts): number {
  return Date.UTC(date.year, date.month - 1, date.day) / DAY_MS;
}

function compareDate(a: DateParts, b: DateParts): number {
  return dayNumber(a) - dayNumber(b);
}

function addYearsClamped(date: DateParts, years: number): DateParts {
  return createDate(date.year + years, date.month, date.day);
}

function addMonthsClamped(date: DateParts, months: number): DateParts {
  const monthIndex = date.year * 12 + date.month - 1 + months;
  const year = Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12 + 1;
  return createDate(year, month, date.day);
}

/**
 * Add an age to a birthday using calendar years. A Feb 29 birthday becomes
 * Feb 28 in a non-leap target year instead of overflowing into March.
 */
export function targetDateAtAge(birthday: string, age: number): string | null {
  const birthDate = parseDate(birthday);
  if (!birthDate || !Number.isFinite(age) || age < 0) return null;
  return formatDate(addYearsClamped(birthDate, Math.round(age)));
}

/**
 * Calendar difference anchored to the original day. End-of-month additions
 * clamp to that month's last day (Jan 31 + 1 month = Feb 28/29).
 */
export function calendarDuration(startDate: string, endDate: string): CalendarDuration | null {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end || compareDate(start, end) > 0) return null;

  let years = end.year - start.year;
  if (compareDate(addYearsClamped(start, years), end) > 0) years -= 1;
  const yearAnchor = addYearsClamped(start, years);

  let months = (end.year - yearAnchor.year) * 12 + end.month - yearAnchor.month;
  if (compareDate(addMonthsClamped(yearAnchor, months), end) > 0) months -= 1;
  const monthAnchor = addMonthsClamped(yearAnchor, months);

  return {
    years,
    months,
    days: dayNumber(end) - dayNumber(monthAnchor),
  };
}

export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

export function calculateCalendarCountdown(
  today: string,
  birthday: string,
  targetAge: number,
): CalendarCountdown {
  const currentDate = parseDate(today);
  const targetDate = targetDateAtAge(birthday, targetAge);
  const target = targetDate ? parseDate(targetDate) : null;
  if (!currentDate || !targetDate || !target) return { status: "missing", targetDate: null };

  const difference = compareDate(target, currentDate);
  if (difference < 0) {
    return { status: "past", targetDate, daysRemaining: 0, duration: { years: 0, months: 0, days: 0 } };
  }
  if (difference === 0) {
    return { status: "reached", targetDate, daysRemaining: 0, duration: { years: 0, months: 0, days: 0 } };
  }

  return {
    status: "future",
    targetDate,
    daysRemaining: difference,
    duration: calendarDuration(today, targetDate)!,
  };
}

export function formatCalendarDuration(duration: CalendarDuration): string {
  const units = [
    [duration.years, "year"],
    [duration.months, "month"],
    [duration.days, "day"],
  ] as const;
  const values = units
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value} ${unit}${value === 1 ? "" : "s"}`);
  if (values.length === 0) return "0 days";
  if (values.length === 1) return values[0];
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values[0]}, ${values[1]}, and ${values[2]}`;
}
