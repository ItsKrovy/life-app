import { calendarDateInTimeZone } from "@/lib/timezone";
import type { ElectricityData } from "./types";

export const READING_DAY = 15;
export const READING_HOUR = 21;

export function isCycleEnd(date: string) {
  return date.slice(8) === String(READING_DAY);
}

export function cycleBoundary(date: string, offset = 0) {
  const day = new Date(`${date.slice(0, 7)}-${READING_DAY}T00:00:00Z`);
  day.setUTCMonth(day.getUTCMonth() + offset);
  return day.toISOString().slice(0, 10);
}

export function reminderCalendar(now: Date) {
  const today = calendarDateInTimeZone(undefined, now);
  const thisMonth = cycleBoundary(today);
  // Ulaanbaatar observes UTC+08:00.
  const scheduled = new Date(`${thisMonth}T${READING_HOUR}:00:00+08:00`);
  if (now < scheduled) return { due: cycleBoundary(today, -1), next: scheduled };
  const next = new Date(`${cycleBoundary(today, 1)}T${READING_HOUR}:00:00+08:00`);
  return { due: thisMonth, next };
}

export function meterReminderState(data: ElectricityData) {
  const meter = data.series.at(-1);
  if (!meter) return null;
  return { startedOn: meter.readings[0].date, latestReading: meter.readings.at(-1)!.date };
}
