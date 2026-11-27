import { memo } from "react";
import { format } from "date-fns";
import { nowInTimeZone } from "@/lib/timezone";
import { HEATER_TIME_ZONE, heaterDaySummary, type HeaterSchedule } from "./lib/schedule";

function duration(minutes: number) {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60), remaining = rounded % 60;
  return hours ? `${hours} цаг${remaining ? ` ${remaining} мин` : ""}` : `${remaining} мин`;
}

export const HeaterDailySummary = memo(function HeaterDailySummary({ schedule, dayStart }: { schedule: HeaterSchedule; dayStart: number }) {
  const summary = heaterDaySummary(schedule, dayStart);
  if (!summary) return null;
  return <section aria-label="Өдрийн хуваарийн тойм" className="space-y-4 border-t pt-5">
    <div>
      <h3 className="font-semibold">Өнөөдрийн хуваарь</h3>
      <p className="text-sm text-muted-foreground">{format(nowInTimeZone(HEATER_TIME_ZONE, new Date(dayStart)), "yyyy 'оны' M'-р сарын' d")} · Улаанбаатар</p>
    </div>
    <dl className="grid grid-cols-2 gap-3">
      <div className="rounded-xl border bg-muted/30 p-3"><dt className="text-sm text-muted-foreground">Асаалттай</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{duration(summary.onMinutes)}</dd></div>
      <div className="rounded-xl border bg-muted/30 p-3"><dt className="text-sm text-muted-foreground">Унтраалттай</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{duration(summary.offMinutes)}</dd></div>
    </dl>
  </section>;
});
