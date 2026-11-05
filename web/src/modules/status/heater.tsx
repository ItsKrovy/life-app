import { useState, useSyncExternalStore } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { statusStore } from "./lib/store";
import { useHeaterStatus } from "./indicator";
import { heaterDayStart, type HeaterSchedule } from "./lib/schedule";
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
export function HeaterStatus() {
  const { schedule, status, now } = useHeaterStatus();
  return <DataBoundary source={statusStore} label="Loading heater schedule…">
      <section className="rounded-2xl border bg-card p-5 sm:p-7 max-w-2xl space-y-5">
        <div><h2 className="text-xl font-semibold">Electric heater schedule</h2><p className="mt-2 text-lg" role="status">{status.label}</p>
          {status.nextAt && <p className="text-sm text-muted-foreground">{status.on ? "Turns off" : "Turns on"} at {new Date(status.nextAt).toLocaleString(undefined, { timeZone: "Asia/Ulaanbaatar" })} (Ulaanbaatar)</p>}
          <p className="mt-2 text-sm text-muted-foreground">Based on the schedule you save. This does not control or read the heater.</p></div>
        {now !== null && <HeaterDailySummary schedule={schedule} dayStart={heaterDayStart(now)} />}
        <ScheduleForm schedule={schedule} now={now} />
      </section>
    </DataBoundary>;
}
function ScheduleForm({ schedule, now }: { schedule: HeaterSchedule; now: number | null }) {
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
  const storage = useSyncExternalStore(statusStore.subscribeStorage, statusStore.getStorage, statusStore.getServerStorage);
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
  const live = unchanged && schedule.enabled;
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
    const saved = statusStore.set({ mode, periods: mode === "daily" ? dailyPeriods : periods, updatedAt: new Date().toISOString(), startsAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null, enabled, intervalMinutes: every, onMinutes: on });
    resetForm(saved);
  }}>
    <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Enable schedule</label>
    <label className="block space-y-2"><span>Schedule type</span><select className="heater-input" value={mode} onChange={e => setMode(e.target.value as HeaterSchedule["mode"])}><option value="daily">Daily timer toggles</option><option value="repeat">Repeating ON / OFF cycle</option></select></label>
    {mode === "daily" ? <div className="space-y-3">
      {building ? <DurationScheduleBuilder draft={builderDraft} onChange={setBuilderDraft} onCancel={() => setBuilding(false)} /> : <>
        <p className="text-sm text-muted-foreground">Add the ON and OFF times shown on your mechanical timer. Times use Asia/Ulaanbaatar and repeat daily. An OFF time earlier than ON continues overnight.</p>
        <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => { setBuilderDraft({ start: "01:00", durations: [] }); setBuilding(true); }}>Build with durations</button>
        <DailySchedulePeriods periods={periods} now={now} live={live} onChange={setPeriods} />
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
    {schedule.mode === "repeat" && <RepeatingSchedulePeriods schedule={schedule} now={now} live={live} />}
    </>}
    {!unchanged && <p className="text-sm text-muted-foreground">Save changes to update the live indicator.</p>}
    {source.updatedAt !== schedule.updatedAt && <p role="status" className="text-sm text-muted-foreground">The saved schedule changed while you were editing. Your draft is kept; saving will replace the saved schedule.</p>}
    <button type="submit" className="v2-primary-button" disabled={storage.status === "conflict" || (mode === "daily" && building && dailyPeriods.length === 0)}>Save schedule</button>
    {error && <p role="alert" className="text-red-500">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Schedule synced" : storage.status === "syncing" ? "Saving…" : storage.error ?? "Saved on this device · sync pending."}</p>
  </form>;
}
