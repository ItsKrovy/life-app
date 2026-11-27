/** Personal hub default — Mongolia. Used when the client does not send a zone. */
export const DEFAULT_TIME_ZONE = "Asia/Ulaanbaatar";

export function resolveTimeZone(raw: string | null | undefined): string {
  const tz = raw?.trim();
  if (!tz) return DEFAULT_TIME_ZONE;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/**
 * A Date whose *local* calendar fields match wall-clock time in `timeZone`.
 * date-fns `startOfDay` / `format(..., 'yyyy-MM-dd')` then follow that zone
 * instead of the server's UTC clock.
 */
export function nowInTimeZone(
  timeZone = DEFAULT_TIME_ZONE,
  instant = new Date(),
): Date {
  const parts = new Intl.DateTimeFormat("mn-MN", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const n = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return new Date(
    n("year"),
    n("month") - 1,
    n("day"),
    n("hour"),
    n("minute"),
    n("second"),
  );
}

export function calendarDateInTimeZone(
  timeZone = DEFAULT_TIME_ZONE,
  instant = new Date(),
): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}
