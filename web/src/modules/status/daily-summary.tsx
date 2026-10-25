import { memo } from "react";
import { HEATER_TIME_ZONE, heaterDaySummary, type HeaterSchedule } from "./lib/schedule";

function duration(minutes: number) {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60), remaining = rounded % 60;
  return hours ? `${hours}h${remaining ? ` ${remaining}min` : ""}` : `${remaining}min`;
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
  </section>;
});
