import { useState, type ReactNode } from "react";
import { heaterDayStart, heaterStatus, normalizeSchedule, type HeaterSchedule } from "./lib/schedule";
import { HeaterDailySummary } from "./daily-summary";
import { DailySchedulePeriods, RepeatingSchedulePeriods } from "./schedule-periods";
import { DurationScheduleBuilder, type DurationDraft } from "./duration-builder";
import { buildDailySequence } from "./lib/daily-sequence";

function sortedPeriods(periods: HeaterSchedule["periods"]) {
  return [...periods].sort((a, b) => a.start.localeCompare(b.start));
}
function localInput(iso: string | null) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function ScheduleForm({ schedule, now, onSave, saveLabel = "Save schedule", saveDisabled = false, preview = false, children }: {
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
  const dailyPeriods = building ? buildDailySequence(builderDraft.start, builderDraft.durations)?.periods ?? [] : periods;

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
  const live = preview ? enabled : unchanged && schedule.enabled;
  const timestamp = new Date(start).getTime();
  const draft = preview ? normalizeSchedule({
    mode, periods: dailyPeriods, enabled, updatedAt: "",
    startsAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    intervalMinutes: Number(interval) + Number(duration), onMinutes: Number(duration),
  }) : schedule;
  const saveControls = <div className="space-y-3">
    <button type="submit" className="v2-primary-button" disabled={saveDisabled || (mode === "daily" && building && dailyPeriods.length === 0)}>{saveLabel}</button>
    {error && <p role="alert" className="text-red-500">{error}</p>}
    {children}
  </div>;
  return <form className="space-y-4" onSubmit={(event) => {
    event.preventDefault();
    const on = Number(duration), every = Number(interval) + on, timestamp = new Date(start).getTime();
    if (mode === "repeat" && (!Number.isFinite(timestamp) || !Number.isInteger(every) || every < 2 || every > 10080 || !Number.isInteger(on) || on < 1 || on >= every)) {
      setError("Choose a valid start time and an ON duration shorter than the interval."); return;
    }
    if (mode === "daily" && dailyPeriods.some(p => !p.start || !p.end || p.start === p.end)) {
      setError("Each time range needs different ON and OFF times."); return;
    }
    setError("");
    try {
      const saved = onSave({ mode, periods: mode === "daily" ? dailyPeriods : periods, updatedAt: new Date().toISOString(), startsAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null, enabled, intervalMinutes: every, onMinutes: on });
      resetForm(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the schedule. Your draft is kept.");
    }
  }}>
    {preview && now !== null && <section aria-label="Playground preview" className="space-y-3 rounded-xl border bg-muted/20 p-4">
      <h3 className="font-semibold">Draft preview</h3>
      <p role="status">{heaterStatus(draft, now).label}</p>
      <HeaterDailySummary schedule={draft} dayStart={heaterDayStart(now)} />
    </section>}
    {preview && saveControls}
    <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Enable schedule</label>
    <label className="block space-y-2"><span>Schedule type</span><select className="heater-input" value={mode} onChange={e => setMode(e.target.value as HeaterSchedule["mode"])}><option value="daily">Daily timer toggles</option><option value="repeat">Repeating ON / OFF cycle</option></select></label>
    {mode === "daily" ? <div className="space-y-3">
      {building ? <DurationScheduleBuilder draft={builderDraft} onChange={setBuilderDraft} onCancel={() => setBuilding(false)} /> : <>
        <p className="text-sm text-muted-foreground">Add the ON and OFF times shown on your mechanical timer. Times use Asia/Ulaanbaatar and repeat daily. An OFF time earlier than ON continues overnight.</p>
        <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => { setBuilderDraft({ start: "01:00", durations: [] }); setBuilding(true); }}>Build with durations</button>
        {preview && periods.length > 6 ? <details className="space-y-3 rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-medium">View or edit {periods.length} ON periods</summary>
          <DailySchedulePeriods periods={periods} now={now} live={live} onChange={setPeriods} />
        </details> : <DailySchedulePeriods periods={periods} now={now} live={live} onChange={setPeriods} />}
        <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => setPeriods(items => [...items, { start: "", end: "" }])}>Add ON period</button>
        <p className="text-sm text-muted-foreground">Outside these ranges, the heater is OFF.</p>
      </>}
    </div> : <>
    <label className="block space-y-2"><span>Known ON start time (this device’s local time)</span><input className="heater-input" type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-2"><span>Stay OFF for (minutes)</span><input className="heater-input" type="number" min="1" max="10079" required value={interval} onChange={e => setIntervalValue(e.target.value)} /></label>
      <label className="space-y-2"><span>Stay ON for (minutes)</span><input className="heater-input" type="number" min="1" max="10079" required value={duration} onChange={e => setDuration(e.target.value)} /></label>
    </div>
    <p className="text-sm text-muted-foreground">Default: ON for 30 minutes, then OFF for 2 hours 30 minutes. The cycle repeats continuously across midnight.</p>
    {draft.mode === "repeat" && <RepeatingSchedulePeriods schedule={draft} now={now} live={live} />}
    </>}
    {!unchanged && <p className="text-sm text-muted-foreground">{preview ? "Changes are previewed above. Save to keep them on this device." : "Save changes to update the live indicator."}</p>}
    {!preview && source.updatedAt !== schedule.updatedAt && <p role="status" className="text-sm text-muted-foreground">The saved schedule changed while you were editing. Your draft is kept; saving will replace the saved schedule.</p>}
    {!preview && saveControls}
  </form>;
}
