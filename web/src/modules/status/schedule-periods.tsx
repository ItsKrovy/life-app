import { useMemo } from "react";
import { defaultSchedule, heaterDayStart, heaterDaySummary, type HeaterSchedule } from "./lib/schedule";

function duration(minutes: number) {
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60), remaining = rounded % 60;
  return hours ? `${hours} цаг${remaining ? ` ${remaining} мин` : ""}` : `${remaining} мин`;
}

function time(minutes: number) {
  const rounded = Math.round(minutes);
  return `${String(Math.floor(rounded / 60)).padStart(2, "0")}:${String(rounded % 60).padStart(2, "0")}`;
}

function minuteOf(value: string) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
}

function containsMinute(start: number, end: number, current: number | null) {
  if (current === null || start === end) return false;
  return start < end ? current >= start && current < end : current >= start || current < end;
}

function PeriodProgress({ start, end, current, label }: { start: number; end: number; current: number; label: string }) {
  const total = end > start ? end - start : end - start + 1440;
  const elapsed = Math.min(total, Math.max(0, current - start + (current < start ? 1440 : 0)));
  const percent = elapsed / total * 100;
  const remaining = duration(Math.ceil(total - elapsed));
  return <div className="basis-full space-y-2">
    <div className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-400">
      <span>Яг одоо</span><span className="tabular-nums">{remaining} үлдсэн</span>
    </div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={`${Math.round(percent)}% өнгөрсөн, ${remaining} үлдсэн`} className="h-2 overflow-hidden rounded-full bg-emerald-500/15">
      <div className="h-full rounded-full bg-emerald-500 transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </div>
  </div>;
}

const activeClass = "border-emerald-500 bg-emerald-500/10";

export function DailySchedulePeriods({ periods, now, live, onChange }: {
  periods: HeaterSchedule["periods"];
  now: number | null;
  live: boolean;
  onChange: (periods: HeaterSchedule["periods"]) => void;
}) {
  const gaps = useMemo(() => {
    // Use the merged schedule so overlaps never create a false OFF gap.
    const off = heaterDaySummary({ ...defaultSchedule(), periods }, 0)?.periods.filter(period => !period.on) ?? [];
    const first = off[0], last = off.at(-1);
    if (off.length > 1 && first.start === 0 && last?.end === 1440) {
      off.splice(0, 1);
      off.splice(-1, 1, { start: last.start, end: first.end + 1440, on: false });
    }
    return new Map(off.map(gap => {
      const index = periods.findIndex(period => Number.isFinite(minuteOf(period.start)) && minuteOf(period.end) === gap.start % 1440 && period.start !== period.end);
      return [index, gap];
    }));
  }, [periods]);
  const current = live && now !== null ? (now - heaterDayStart(now)) / 60000 : null;
  return <ol aria-label="Халаагуурын өдрийн хуваарь" className="space-y-3">
    {periods.map((period, index) => {
      const start = minuteOf(period.start), end = minuteOf(period.end);
      const valid = Number.isFinite(start) && Number.isFinite(end) && start !== end;
      const active = valid && containsMinute(start, end, current);
      const gap = gaps.get(index);
      const gapActive = gap && containsMinute(gap.start % 1440, gap.end % 1440, current);
      return <li key={index} className="space-y-3">
        <div aria-current={active ? "time" : undefined} className={`space-y-3 rounded-xl border p-3 ${active ? activeClass : ""}`}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-amber-600 dark:text-amber-400">Асаах</span>
            {valid && <span className="text-muted-foreground tabular-nums">{duration((end - start + 1440) % 1440)}{end < start ? " · шөнөжин" : ""}</span>}
            <button type="button" className="ml-auto px-2 py-2 text-sm" aria-label={`Цагийн муж хасах ${index + 1}`} onClick={() => onChange(periods.filter((_, i) => i !== index))}>Хасах</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="min-w-0">Асаах<input aria-label={`${index + 1}-р мужийн асаах цаг`} className="heater-input" type="time" required value={period.start} onChange={e => onChange(periods.map((p, i) => i === index ? { ...p, start: e.target.value } : p))} /></label>
            <label className="min-w-0">Унтраах<input aria-label={`${index + 1}-р мужийн унтраах цаг`} className="heater-input" type="time" required value={period.end} onChange={e => onChange(periods.map((p, i) => i === index ? { ...p, end: e.target.value } : p))} /></label>
          </div>
          {active && current !== null && <PeriodProgress start={start} end={end} current={current} label="Халаагуур асах хугацаа" />}
        </div>
        {gap && <div role="group" aria-label="Унтраалттай хугацаа" aria-current={gapActive ? "time" : undefined} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 text-sm ${gapActive ? activeClass : "border-dashed text-muted-foreground"}`}>
          <span className="font-semibold">Унтраах</span>
          <span className="tabular-nums">{time(gap.start)}–{time(gap.end % 1440)}{gap.end >= 1440 ? " (маргааш)" : ""}</span>
          <span className="ml-auto tabular-nums">{duration(gap.end - gap.start)}</span>
          {gapActive && current !== null && <PeriodProgress start={gap.start} end={gap.end} current={current} label="Халаагуур унтрах хугацаа" />}
        </div>}
      </li>;
    })}
  </ol>;
}

export function RepeatingSchedulePeriods({ schedule, now, live }: { schedule: HeaterSchedule; now: number | null; live: boolean }) {
  const dayStart = now === null ? null : heaterDayStart(now);
  const summary = useMemo(() => dayStart === null ? null : heaterDaySummary(schedule, dayStart), [schedule, dayStart]);
  if (!summary || now === null) return null;
  const current = live ? (now - summary.dayStart) / 60000 : null;
  const elapsed = (now - Date.parse(schedule.startsAt!)) / 60000;
  const phase = elapsed >= 0 ? elapsed % schedule.intervalMinutes : null;
  return <ol aria-label="Өнөөдрийн халаагуурын хуваарь" className="space-y-2">
    {summary.periods.map(period => {
      const active = containsMinute(period.start, period.end, current);
      return <li key={period.start} aria-current={active ? "time" : undefined} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2 text-sm ${active ? activeClass : ""}`}>
        <span className={`font-semibold ${period.on ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{period.on ? "Асаалттай" : "Унтраалттай"}</span>
        <span className="tabular-nums">{time(period.start)}–{time(period.end)}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{duration(period.end - period.start)}</span>
        {active && current !== null && <PeriodProgress
          start={phase === null ? period.start : period.on ? 0 : schedule.onMinutes}
          end={phase === null ? period.end : period.on ? schedule.onMinutes : schedule.intervalMinutes}
          current={phase ?? current}
          label={period.on ? "Халаагуур асах хугацаа" : "Халаагуур унтрах хугацаа"}
        />}
      </li>;
    })}
  </ol>;
}
