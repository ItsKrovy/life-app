import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { heaterDayStart, heaterStatus, normalizeSchedule, type HeaterSchedule } from "./lib/schedule";
import { HeaterDailySummary } from "./daily-summary";
import { DailyToggleGrid } from "./daily-toggle-grid";
import { DailySchedulePeriods, RepeatingSchedulePeriods } from "./schedule-periods";
import { DurationScheduleBuilder, type DurationDraft } from "./duration-builder";
import { buildDailySequence } from "./lib/daily-sequence";

function sortedPeriods(periods: HeaterSchedule["periods"]) {
  return [...periods].sort((a, b) => a.start.localeCompare(b.start));
}
function localInput(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function ScheduleForm({ schedule, now, onSave, saveLabel = "Хуваарь хадгалах", saveDisabled = false, preview = false, children }: {
  schedule: HeaterSchedule;
  now: number | null;
  onSave: (schedule: HeaterSchedule) => HeaterSchedule;
  saveLabel?: string;
  saveDisabled?: boolean;
  preview?: boolean;
  children?: ReactNode;
}) {
  const [source, setSource] = useState(schedule);
  const [mode, setMode] = useState(schedule.mode);
  const [periods, setPeriods] = useState(() => sortedPeriods(schedule.periods));
  const [building, setBuilding] = useState(false);
  const [builderDraft, setBuilderDraft] = useState<DurationDraft>({ start: "01:00", durations: [] });
  const [start, setStart] = useState(() => localInput(schedule.startsAt));
  const [interval, setIntervalValue] = useState(String(schedule.intervalMinutes - schedule.onMinutes));
  const [duration, setDuration] = useState(String(schedule.onMinutes));
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [error, setError] = useState("");
  const dailyPeriods = useMemo(() => building
    ? buildDailySequence(builderDraft.start, builderDraft.durations)?.periods ?? []
    : periods, [builderDraft, building, periods]);

  function matches(value: HeaterSchedule) {
    const savedPeriods = sortedPeriods(value.periods);
    return enabled === value.enabled && mode === value.mode && (mode === "daily"
      ? dailyPeriods.length === savedPeriods.length && sortedPeriods(dailyPeriods).every((p, i) => p.start === savedPeriods[i].start && p.end === savedPeriods[i].end)
      : start === localInput(value.startsAt) && Number(duration) === value.onMinutes && Number(interval) + Number(duration) === value.intervalMinutes);
  }

  function resetForm(value: HeaterSchedule) {
    setSource(value);
    setMode(value.mode);
    setPeriods(sortedPeriods(value.periods));
    setBuilding(false);
    setBuilderDraft({ start: "01:00", durations: [] });
    setStart(localInput(value.startsAt));
    setIntervalValue(String(value.intervalMinutes - value.onMinutes));
    setDuration(String(value.onMinutes));
    setEnabled(value.enabled);
    setError("");
  }

  // Keep the form's base while editing, so canceling/reverting an untouched
  // draft can still adopt a refresh. Save acknowledgments cannot erase new edits.
  if (source !== schedule && !building && matches(source)) resetForm(schedule);
  const unchanged = matches(schedule);
  const live = enabled && (preview || unchanged);
  const dayStart = now === null ? null : heaterDayStart(now);
  const invalidPeriods = dailyPeriods.some(p => !p.start || !p.end || p.start === p.end);
  const daily = mode === "daily";
  const timestamp = new Date(start).getTime();
  const startsAt = start === localInput(source.startsAt) ? source.startsAt
    : Number.isFinite(timestamp) ? new Date(timestamp).toISOString()
    : null;
  const draft = normalizeSchedule({
    mode, periods: dailyPeriods, enabled, updatedAt: "", startsAt,
    intervalMinutes: Number(interval) + Number(duration), onMinutes: Number(duration),
  });
  const cannotSave = saveDisabled || (!preview && unchanged && !building) || (daily && building && dailyPeriods.length === 0);
  return <form className="space-y-3" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (cannotSave) return;
    const on = Number(duration), every = Number(interval) + on;
    if (!daily && (!Number.isFinite(timestamp) || !Number.isInteger(every) || every < 2 || every > 10080 || !Number.isInteger(on) || on < 1 || on >= every)) {
      setError("Эхлэх цаг болон мөчлөгийн хугацаанаас богино асах хугацаа оруулна уу."); return;
    }
    if (daily && invalidPeriods) {
      setError("Хугацаа бүрийн асах, унтрах цагийг ялгаатай оруулна уу."); return;
    }
    setError("");
    try {
      const saved = onSave({ ...draft, periods: daily ? dailyPeriods : periods, updatedAt: new Date().toISOString() });
      resetForm(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Хуваарийг хадгалж чадсангүй. Таны засвар хэвээр байна.");
    }
  }}>
    {preview && now !== null && <p role="status" className="text-sm">{heaterStatus(draft, now).label}</p>}
    {daily ? <DailyToggleGrid periods={dailyPeriods} enabled={enabled}
      currentMinute={live && now !== null && dayStart !== null ? Math.floor((now - dayStart) / 60000) : null}
      onChange={building || invalidPeriods ? undefined : setPeriods} />
      : dayStart !== null && <HeaterDailySummary schedule={preview ? draft : schedule} dayStart={dayStart} />}
    {daily && invalidPeriods && <p className="text-xs text-muted-foreground">Цагийн хүснэгтийг ашиглахын тулд асах, унтрах цагийг бөглөнө үү.</p>}
    {daily && building && <p className="text-xs text-muted-foreground">Цагийн хүснэгтийг засахын тулд үүсгэсэн хуваариа хадгалах эсвэл цуцална уу.</p>}
    <div className="flex flex-wrap items-center gap-2 border-t pt-3">
      <Button type="button" variant="outline" disabled={unchanged && !building} onClick={() => resetForm(schedule)}>Өөрчлөлт буцаах</Button>
      {daily && <Button type="button" variant="outline" disabled={building || periods.length === 0} onClick={() => setPeriods([])}>Бүгдийг арилгах</Button>}
      <Button type="submit" className="ml-auto" disabled={cannotSave}>{saveLabel}</Button>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <label className="flex min-h-6 items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Хуваарийг идэвхжүүлэх
      </label>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        {children}
        {(!unchanged || building) && <p className="text-xs text-muted-foreground">Хадгалаагүй өөрчлөлт</p>}
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!preview && source.updatedAt !== schedule.updatedAt && <p role="status" className="text-sm text-muted-foreground">Таныг засварлаж байх үед хадгалсан хуваарь шинэчлэгдлээ. Таны засвар хэвээр байна. Хадгалбал шинэчилсэн хуваарийг солино.</p>}
    <details open={schedule.mode === "repeat"} className="group rounded-xl border px-3 py-2 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 font-medium">
        Нарийвчилсан тохиргоо
        <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="mt-3 space-y-3">
        <label className="block space-y-2">
          <span>Хуваарийн төрөл</span>
          <select className="heater-input" value={mode} onChange={event => {
            const next = event.target.value as HeaterSchedule["mode"];
            if (next === "repeat" && !start) setStart(localInput(new Date().toISOString()));
            setMode(next);
          }}>
            <option value="daily">Өдөр бүрийн хуваарь</option>
            <option value="repeat">Асах, унтрах мөчлөг</option>
          </select>
        </label>
        {daily ? <div className="space-y-3">
          {!preview && dayStart !== null && <HeaterDailySummary schedule={schedule} dayStart={dayStart} />}
          {building ? <DurationScheduleBuilder draft={builderDraft} onChange={setBuilderDraft} onCancel={() => setBuilding(false)} /> : <>
            <p className="text-sm text-muted-foreground">Улаанбаатарын цагаар оруулна уу. Унтрах цаг нь асах цагаас эрт байвал дараагийн өдөр унтарна.</p>
            <Button type="button" variant="outline" onClick={() => { setBuilderDraft({ start: "01:00", durations: [] }); setBuilding(true); }}>Хугацаагаар хуваарь үүсгэх</Button>
            {preview && periods.length > 6 ? <details className="space-y-3 rounded-xl border p-3">
              <summary className="cursor-pointer text-sm font-medium">Асах {periods.length} хугацааг харах, засах</summary>
              <DailySchedulePeriods periods={periods} now={now} live={live} onChange={setPeriods} />
            </details> : <DailySchedulePeriods periods={periods} now={now} live={live} onChange={setPeriods} />}
            <Button type="button" variant="outline" onClick={() => setPeriods(items => [...items, { start: "", end: "" }])}>Асах цагийн хязгаар нэмэх</Button>
          </>}
        </div> : <>
          <label className="block space-y-2"><span>Эхлэх цаг (төхөөрөмжийн цагаар)</span><input className="heater-input" type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2"><span>Унтраалттай байх хугацаа (мин)</span><input className="heater-input" type="number" min="1" max="10079" required value={interval} onChange={e => setIntervalValue(e.target.value)} /></label>
            <label className="space-y-2"><span>Асаалттай байх хугацаа (мин)</span><input className="heater-input" type="number" min="1" max="10079" required value={duration} onChange={e => setDuration(e.target.value)} /></label>
          </div>
          <p className="text-sm text-muted-foreground">Мөчлөг шөнө дунд ч тасралтгүй давтана.</p>
          {(preview || schedule.mode === "repeat") && <RepeatingSchedulePeriods schedule={preview ? draft : schedule} now={now} live={live} />}
        </>}
      </div>
    </details>
  </form>;
}
