import { sequenceTime } from "./daily-sequence";
import { defaultSchedule, heaterDaySummary, type HeaterSchedule } from "./schedule";

export const SLOT_MINUTES = 15;
export const DAY_MINUTES = 24 * 60;

export function dailyGrid(periods: HeaterSchedule["periods"]) {
  const summary = heaterDaySummary({ ...defaultSchedule(), periods }, 0);
  const minutes = new Uint8Array(DAY_MINUTES);
  for (const range of summary?.periods ?? []) {
    if (range.on) minutes.fill(1, range.start, range.end);
  }
  return { minutes, ranges: summary?.periods ?? [{ start: 0, end: DAY_MINUTES, on: false }], onMinutes: summary?.onMinutes ?? 0 };
}

export function heatingInSlot(minutes: Uint8Array, start: number) {
  return minutes.subarray(start, start + SLOT_MINUTES).reduce((sum, minute) => sum + minute, 0);
}

export function toggleHeatingSlot(minutes: Uint8Array, start: number): HeaterSchedule["periods"] {
  const next = minutes.slice();
  next.fill(heatingInSlot(minutes, start) === SLOT_MINUTES ? 0 : 1, start, start + SLOT_MINUTES);
  const firstOff = next.indexOf(0);
  // All-day heating uses two ranges because equal start and end mean an empty range.
  if (firstOff === -1) return [{ start: "00:00", end: "12:00" }, { start: "12:00", end: "00:00" }];

  // Start at an OFF minute so an overnight run stays a single range.
  const periods: HeaterSchedule["periods"] = [];
  let onStart: number | null = null;
  for (let minute = firstOff + 1; minute <= firstOff + DAY_MINUTES; minute++) {
    if (next[minute % DAY_MINUTES]) {
      onStart ??= minute;
    } else if (onStart !== null) {
      periods.push({ start: sequenceTime(onStart), end: sequenceTime(minute) });
      onStart = null;
    }
  }
  return periods.sort((a, b) => a.start.localeCompare(b.start));
}
