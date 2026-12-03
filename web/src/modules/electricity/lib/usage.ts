import type { ElectricityData } from "./types";

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => Date.parse(date) / DAY_MS;
const monthNumber = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const monthKey = (index: number) => `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`;

type Interval = { from: string; to: string; days: number; kwh: number };
type Month = { month: string; days: number; coveredDays: number; kwh: number; estimated: boolean };

export function calculateUsage(data: ElectricityData, today: string) {
  const intervals: Interval[] = [];
  const months = new Map<string, Month>();
  const firstDate = data.series[0]?.readings[0].date;
  const lastDate = data.series.at(-1)?.readings.at(-1)?.date;
  if (firstDate && lastDate) {
    for (let index = monthNumber(firstDate); index <= monthNumber(lastDate); index++) {
      const month = monthKey(index);
      months.set(month, { month, days: dayNumber(`${monthKey(index + 1)}-01`) - dayNumber(`${month}-01`),
        coveredDays: 0, kwh: 0, estimated: false });
    }
  }

  let days = 0;
  let kwh = 0;
  for (const { readings } of data.series) {
    for (let index = 1; index < readings.length; index++) {
      const previous = readings[index - 1];
      const current = readings[index];
      const start = dayNumber(previous.date);
      const end = dayNumber(current.date);
      const interval = { from: previous.date, to: current.date, days: end - start, kwh: current.kwh - previous.kwh };
      intervals.push(interval);
      days += interval.days;
      kwh += interval.kwh;

      // A pair of readings covers [start, end). An end reading on the first
      // of the month gives the previous month its final day of coverage.
      const first = monthNumber(previous.date);
      const last = monthNumber(new Date((end - 1) * DAY_MS).toISOString().slice(0, 10));
      for (let monthIndex = first; monthIndex <= last; monthIndex++) {
        const month = months.get(monthKey(monthIndex))!;
        const monthStart = dayNumber(`${month.month}-01`);
        const overlap = Math.min(end, monthStart + month.days) - Math.max(start, monthStart);
        month.coveredDays += overlap;
        month.kwh += interval.kwh * (overlap / interval.days);
        month.estimated ||= first !== last;
      }
    }
  }

  const complete = (month: Month | undefined): month is Month => !!month && month.coveredDays === month.days;
  const monthly = [...months.values()].reverse();
  const highest = monthly.filter(complete).reduce<Month | undefined>(
    (best, month) => !best || month.kwh > best.kwh ? month : best, undefined,
  );
  const currentMonth = monthNumber(today);
  const yearFrom = monthKey(currentMonth - 12);
  const yearTo = monthKey(currentMonth - 1);
  const yearMonths = Array.from({ length: 12 }, (_, i) => months.get(monthKey(currentMonth - 12 + i))).filter(complete);

  return {
    latest: intervals.at(-1),
    average: days ? { from: intervals[0].from, to: intervals.at(-1)!.to, days, kwh, kwhPerDay: kwh / days } : undefined,
    monthly,
    highest,
    year: {
      from: yearFrom, to: yearTo, coveredMonths: yearMonths.length,
      kwh: yearMonths.length === 12 ? yearMonths.reduce((total, month) => total + month.kwh, 0) : undefined,
      estimated: yearMonths.some(month => month.estimated),
    },
  };
}
