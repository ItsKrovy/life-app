import { memo } from "react";
import { HEATER_TIME_ZONE, heaterDaySummary, type HeaterSchedule } from "./lib/schedule";

function duration(minutes: number) {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60), remaining = rounded % 60;
  return hours ? `${hours}h${remaining ? ` ${remaining}min` : ""}` : `${remaining}min`;
}

function time(minutes: number) {
  const rounded = Math.round(minutes);
  return `${String(Math.floor(rounded / 60)).padStart(2, "0")}:${String(rounded % 60).padStart(2, "0")}`;
}

export const HeaterDailySummary = memo(function HeaterDailySummary({ schedule, dayStart }: { schedule: HeaterSchedule; dayStart: number }) {
  const summary = heaterDaySummary(schedule, dayStart);
  if (!summary) return null;
  return <section aria-label="Daily heater summary" className="space-y-4 border-t pt-5">
    <div>
      <h3 className="font-semibold">Today's scheduled use</h3>
      <p className="text-sm text-muted-foreground">{new Date(dayStart).toLocaleDateString(undefined, { timeZone: HEATER_TIME_ZONE, year: "numeric", month: "short", day: "numeric" })} · Ulaanbaatar</p>
    </div>
    <dl className="grid grid-cols-2 gap-3">
      <div className="rounded-xl border bg-muted/30 p-3"><dt className="text-sm text-muted-foreground">Heater ON</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{duration(summary.onMinutes)}</dd></div>
      <div className="rounded-xl border bg-muted/30 p-3"><dt className="text-sm text-muted-foreground">Heater OFF</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{duration(summary.offMinutes)}</dd></div>
    </dl>
    <details open>
      <summary className="cursor-pointer text-sm font-medium">ON / OFF times and gaps</summary>
      <p className="mt-2 text-sm text-muted-foreground">OFF rows show the time between runs. Overnight runs are split at midnight.</p>
      <ol aria-label="Today's heater timetable" className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {summary.periods.map(period => <li key={period.start} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm">
          <span className={`w-9 font-semibold ${period.on ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{period.on ? "ON" : "OFF"}</span>
          <span className="tabular-nums">{time(period.start)}–{time(period.end)}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">{duration(period.end - period.start)}</span>
        </li>)}
      </ol>
    </details>
  </section>;
});
