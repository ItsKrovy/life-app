import { useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { DataBoundary } from "@/components/ui/data-loading";
import { statusStore } from "./lib/store";
import { useHeaterStatus } from "./indicator";
import { heaterDayStart, type HeaterSchedule } from "./lib/schedule";
import { HeaterDailySummary } from "./daily-summary";
function localInput(iso: string | null) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function StatusPage() {
  const { schedule, status, now } = useHeaterStatus();
  return <div className="space-y-6">
    <header className="life-page-header"><div><p className="v2-eyebrow">STATUS</p><h1>Everyday schedules</h1></div></header>
    <nav className="v2-subnav" aria-label="Status"><Link className="v2-subnav-link active" to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule" }}>Electric heater schedule</Link></nav>
    <DataBoundary source={statusStore} label="Loading heater schedule…">
      <section className="rounded-2xl border bg-card p-5 sm:p-7 max-w-2xl space-y-5">
        <div><h2 className="text-xl font-semibold">Electric heater schedule</h2><p className="mt-2 text-lg" role="status">{status.label}</p>
          {status.nextAt && <p className="text-sm text-muted-foreground">{status.on ? "Turns off" : "Turns on"} at {new Date(status.nextAt).toLocaleString(undefined, { timeZone: "Asia/Ulaanbaatar" })} (Ulaanbaatar)</p>}
          <p className="mt-2 text-sm text-muted-foreground">Based on the schedule you save. This does not control or read the heater.</p></div>
        {now !== null && <HeaterDailySummary schedule={schedule} dayStart={heaterDayStart(now)} />}
        <ScheduleForm key={schedule.updatedAt} schedule={schedule} />
      </section>
    </DataBoundary>
  </div>;
}
function ScheduleForm({ schedule }: { schedule: HeaterSchedule }) {
  const [mode, setMode] = useState(schedule.mode);
  const [periods, setPeriods] = useState(schedule.periods);
  const [start, setStart] = useState(localInput(schedule.startsAt));
  const [interval, setIntervalValue] = useState(String(schedule.intervalMinutes - schedule.onMinutes));
  const [duration, setDuration] = useState(String(schedule.onMinutes));
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [error, setError] = useState("");
  const storage = useSyncExternalStore(statusStore.subscribeStorage, statusStore.getStorage, statusStore.getServerStorage);
  return <form className="space-y-4" onSubmit={(event) => {
    event.preventDefault();
    const on = Number(duration), every = Number(interval) + on, timestamp = new Date(start).getTime();
    if (mode === "repeat" && (!Number.isFinite(timestamp) || !Number.isInteger(every) || every < 2 || every > 10080 || !Number.isInteger(on) || on < 1 || on >= every)) {
      setError("Choose a valid start time and an ON duration shorter than the interval."); return;
    }
    if (mode === "daily" && periods.some(p => !p.start || !p.end || p.start === p.end)) {
      setError("Each time range needs different ON and OFF times."); return;
    }
    setError("");
    statusStore.set({ mode, periods, updatedAt: new Date().toISOString(), startsAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null, enabled, intervalMinutes: every, onMinutes: on });
  }}>
    <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />Enable schedule</label>
    <label className="block space-y-2"><span>Schedule type</span><select className="heater-input" value={mode} onChange={e => setMode(e.target.value as HeaterSchedule["mode"])}><option value="daily">Daily timer toggles</option><option value="repeat">Repeating ON / OFF cycle</option></select></label>
    {mode === "daily" ? <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Add the ON and OFF times shown on your mechanical timer. Times use Asia/Ulaanbaatar and repeat daily. An OFF time earlier than ON continues overnight.</p>
      {periods.map((period, index) => <div key={index} className="flex flex-wrap items-end gap-3">
        <label className="flex-1">ON<input aria-label={`Range ${index + 1} ON time`} className="heater-input" type="time" required value={period.start} onChange={e => setPeriods(items => items.map((p, i) => i === index ? { ...p, start: e.target.value } : p))} /></label>
        <label className="flex-1">OFF<input aria-label={`Range ${index + 1} OFF time`} className="heater-input" type="time" required value={period.end} onChange={e => setPeriods(items => items.map((p, i) => i === index ? { ...p, end: e.target.value } : p))} /></label>
        <button type="button" className="px-2 py-3 text-sm" aria-label={`Remove range ${index + 1}`} onClick={() => setPeriods(items => items.filter((_, i) => i !== index))}>Remove</button>
      </div>)}
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => setPeriods(items => [...items, { start: "", end: "" }])}>Add ON period</button>
      <p className="text-sm text-muted-foreground">Outside these ranges, the heater is OFF.</p>
    </div> : <>
    <label className="block space-y-2"><span>Known ON start time (this device’s local time)</span><input className="heater-input" type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-2"><span>Stay OFF for (minutes)</span><input className="heater-input" type="number" min="1" max="10079" required value={interval} onChange={e => setIntervalValue(e.target.value)} /></label>
      <label className="space-y-2"><span>Stay ON for (minutes)</span><input className="heater-input" type="number" min="1" max="10079" required value={duration} onChange={e => setDuration(e.target.value)} /></label>
    </div>
    <p className="text-sm text-muted-foreground">Default: ON for 30 minutes, then OFF for 2 hours 30 minutes. The cycle repeats continuously across midnight.</p>
    </>}
    <button type="submit" className="v2-primary-button" disabled={storage.status === "conflict"}>Save schedule</button>
    {error && <p role="alert" className="text-red-500">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Schedule synced" : storage.status === "syncing" ? "Saving…" : storage.error ?? "Saved on this device · sync pending."}</p>
  </form>;
}
