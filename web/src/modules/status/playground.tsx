import { useEffect, useState } from "react";
import { useHeaterClock } from "./indicator";
import { defaultSchedule, normalizeSchedule, type HeaterSchedule } from "./lib/schedule";
import { ScheduleForm } from "./schedule-form";
import { HEATER_PRESETS, scheduleFromPreset } from "./lib/heater-presets";
import { HeaterPresetPicker } from "./preset-picker";

export const HEATER_PLAYGROUND_KEY = "life:heater-playground-v1";

function sampleSchedule(): HeaterSchedule {
  return { ...defaultSchedule(), periods: [
    { start: "01:00", end: "01:45" },
    { start: "03:00", end: "03:45" },
    { start: "23:30", end: "00:15" },
  ] };
}

export function HeaterPlayground() {
  const now = useHeaterClock();
  const [schedule, setSchedule] = useState<HeaterSchedule | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(HEATER_PLAYGROUND_KEY);
      const value = saved === null ? null : JSON.parse(saved);
      setSchedule(saved === null ? sampleSchedule() : normalizeSchedule(value?.schedule ?? value));
      setPresetId(HEATER_PRESETS.find(preset => preset.id === value?.presetId)?.id ?? null);
      setMessage(saved === null ? "Sample loaded. Save to keep your changes on this device." : "Saved on this device only.");
    } catch {
      setSchedule(sampleSchedule());
      setLoadError("Could not load the local playground. You can still try the sample schedule.");
    }
  }, []);

  function save(next: HeaterSchedule) {
    try {
      // Intentionally separate from statusStore: no document save or Pusher event.
      window.localStorage.setItem(HEATER_PLAYGROUND_KEY, JSON.stringify({ schedule: next, presetId }));
    } catch {
      throw new Error("Could not save on this device. Browser storage is unavailable or full. Your draft is kept in this tab.");
    }
    setSchedule(next);
    setLoadError("");
    setMessage("Saved on this device only.");
    return next;
  }

  return <section aria-label="Heater schedule playground" className="space-y-3 rounded-2xl border bg-card p-3 sm:p-5">
    <div className="space-y-2">
      <h1 className="text-lg font-semibold">Heater schedule playground</h1>
      <p className="text-sm text-muted-foreground">Try the sample or load a preset. Playground schedules are saved only in this browser.</p>
    </div>
    {schedule === null ? <p role="status">Loading local playground…</p> : <>
      <HeaterPresetPicker presetId={presetId} onSelect={preset => {
        setSchedule(scheduleFromPreset(preset));
        setPresetId(preset.id);
        setRevision(value => value + 1);
        setMessage(`${preset.name} loaded. Save to keep it on this device.`);
      }} />
      {presetId && <p className="text-sm text-muted-foreground">Based on {HEATER_PRESETS.find(preset => preset.id === presetId)?.name}. You can adjust the times below.</p>}
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => {
        setSchedule(sampleSchedule());
        setPresetId(null);
        setRevision(value => value + 1);
        setMessage("Sample loaded. Save to keep your changes on this device.");
      }}>Reset to sample</button>
      {loadError && <p role="alert" className="text-sm text-red-500">{loadError}</p>}
      <ScheduleForm key={revision} schedule={schedule} now={now} onSave={save} saveLabel="Save on this device" preview>
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
      </ScheduleForm>
    </>}
  </section>;
}
