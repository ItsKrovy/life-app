import type { HeaterSchedule } from "./schedule";

export function sequenceTime(minute: number) {
  const withinDay = minute % 1440;
  return `${String(Math.floor(withinDay / 60)).padStart(2, "0")}:${String(withinDay % 60).padStart(2, "0")}`;
}

/** Convert alternating ON durations and OFF gaps into the shared daily ranges. */
export function buildDailySequence(start: string, durations: number[]) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start)) return null;
  const startMinute = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
  const periods: HeaterSchedule["periods"] = [];
  const steps: { on: boolean; start: number; end: number; minutes: number }[] = [];
  let elapsed = 0;
  for (const [index, minutes] of durations.entries()) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes >= 1440 || elapsed + minutes > 1440) return null;
    const from = startMinute + elapsed;
    const on = index % 2 === 0;
    if (on) periods.push({ start: sequenceTime(from), end: sequenceTime(from + minutes) });
    steps.push({ on, start: from, end: from + minutes, minutes });
    elapsed += minutes;
  }
  return { periods, steps, elapsed, nextMinute: startMinute + elapsed, remaining: 1440 - elapsed };
}
