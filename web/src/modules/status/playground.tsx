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
      setMessage(saved === null ? "Жишээ хуваарийг ачааллаа. Өөрчлөлтөө энэ төхөөрөмжид хадгалж болно." : "Зөвхөн энэ төхөөрөмжид хадгаллаа.");
    } catch {
      setSchedule(sampleSchedule());
      setLoadError("Энэ төхөөрөмжийн хуваарийг ачаалж чадсангүй. Жишээ хуваарийг туршиж болно.");
    }
  }, []);

  function save(next: HeaterSchedule) {
    try {
      // Intentionally separate from statusStore: no document save or Pusher event.
      window.localStorage.setItem(HEATER_PLAYGROUND_KEY, JSON.stringify({ schedule: next, presetId }));
    } catch {
      throw new Error("Хөтчийн сан дүүрсэн эсвэл ашиглах боломжгүй тул хадгалж чадсангүй. Таны засвар энэ хуудсанд хэвээр байна.");
    }
    setSchedule(next);
    setLoadError("");
    setMessage("Зөвхөн энэ төхөөрөмжид хадгаллаа.");
    return next;
  }

  return <section aria-label="Халаагуурын хуваарь турших" className="space-y-3 rounded-2xl border bg-card p-3 sm:p-5">
    <div className="space-y-2">
      <h1 className="text-lg font-semibold">Халаагуурын хуваарь турших</h1>
      <p className="text-sm text-muted-foreground">Жишээг турших эсвэл бэлэн хуваарь сонгоно уу. Туршсан хуваарь зөвхөн энэ хөтөчид хадгалагдана.</p>
    </div>
    {schedule === null ? <p role="status">Туршилтын хуваарийг ачаалж байна…</p> : <>
      <HeaterPresetPicker presetId={presetId} onSelect={preset => {
        setSchedule(scheduleFromPreset(preset));
        setPresetId(preset.id);
        setRevision(value => value + 1);
        setMessage(`${preset.name} хуваарийг ачааллаа. Энэ төхөөрөмжид хадгалж болно.`);
      }} />
      {presetId && <p className="text-sm text-muted-foreground">Загвар: {HEATER_PRESETS.find(preset => preset.id === presetId)?.name}. Доорх цагийг өөрчилж болно.</p>}
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => {
        setSchedule(sampleSchedule());
        setPresetId(null);
        setRevision(value => value + 1);
        setMessage("Жишээ хуваарийг ачааллаа. Өөрчлөлтөө энэ төхөөрөмжид хадгалж болно.");
      }}>Жишээ хуваарь сэргээх</button>
      {loadError && <p role="alert" className="text-sm text-red-500">{loadError}</p>}
      <ScheduleForm key={revision} schedule={schedule} now={now} onSave={save} saveLabel="Энэ төхөөрөмжид хадгалах" preview>
        <p role="status" className="text-sm text-muted-foreground">{message}</p>
      </ScheduleForm>
    </>}
  </section>;
}
