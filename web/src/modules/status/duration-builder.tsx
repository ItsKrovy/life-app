import { useRef, useState } from "react";
import { buildDailySequence, sequenceTime } from "./lib/daily-sequence";

export type DurationDraft = { start: string; durations: number[] };

function durationLabel(minutes: number) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours} цаг${rest ? ` ${rest} мин` : ""}` : `${rest} мин`;
}

function timeLabel(minute: number) {
  return `${sequenceTime(minute)}${minute >= 1440 ? " (маргааш)" : ""}`;
}

export function DurationScheduleBuilder({ draft, onChange, onCancel }: {
  draft: DurationDraft;
  onChange: (draft: DurationDraft) => void;
  onCancel: () => void;
}) {
  const { start, durations } = draft;
  const [onDuration, setOnDuration] = useState({ hours: "0", minutes: "30" });
  const [offDuration, setOffDuration] = useState({ hours: "2", minutes: "30" });
  const [error, setError] = useState("");
  const hoursInput = useRef<HTMLInputElement>(null);
  const sequence = buildDailySequence(start, durations);
  const on = durations.length % 2 === 0;
  const state = on ? "Асаалттай" : "Унтраалттай";
  const duration = on ? onDuration : offDuration;
  const setDuration = on ? setOnDuration : setOffDuration;

  function update(nextStart: string, nextDurations: number[]) {
    setError("");
    onChange({ start: nextStart, durations: nextDurations });
  }

  function addStep() {
    const hours = Number(duration.hours), minutes = Number(duration.minutes);
    if (!Number.isInteger(hours) || hours < 0 || hours > 23 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59 || hours * 60 + minutes < 1) {
      setError("Дор хаяж 1 минут оруулна уу. Цаг, минутыг бүхэл тоогоор оруулна.");
      return;
    }
    if (!sequence) {
      setError("Эхний асах цагийг сонгоно уу.");
      return;
    }
    if (!buildDailySequence(start, [...durations, hours * 60 + minutes])) {
      setError(`Дараагийн өдрийн хуваарь эхлэхэд ${durationLabel(sequence.remaining)} үлдэнэ. Оруулсан хугацаагаа богиносгоно уу.`);
      return;
    }
    update(start, [...durations, hours * 60 + minutes]);
    hoursInput.current?.focus();
  }

  return <section aria-label="Үргэлжлэх хугацаагаар хуваарь үүсгэх" className="space-y-4 rounded-xl border bg-muted/20 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Хугацаагаар хуваарь үүсгэх</h3>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={onCancel}>Хуваарь үүсгэхийг цуцлах</button>
    </div>
    <p className="text-sm text-muted-foreground">Эхний асах цагийг сонгоод асаах, унтраах хугацааг ээлжлэн нэмнэ үү. Хадгалбал өдрийн хуваарийг солино. Цуцалбал өмнөх хуваарь хэвээр үлдэнэ.</p>
    <label className="block space-y-2"><span>Эхний асах цаг (Улаанбаатар)</span><input className="heater-input" type="time" required value={start} onChange={event => update(event.target.value, durations)} /></label>
    {sequence && sequence.steps.length > 0 && <ol aria-label="Хуваарийн дараалал" className="space-y-2">
      {sequence.steps.map((step, index) => <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-sm">
        <span className={`font-semibold ${step.on ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{step.on ? "Асаалттай" : "Унтраалттай"}</span>
        <span className="tabular-nums">{timeLabel(step.start)}–{timeLabel(step.end)}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{durationLabel(step.minutes)}</span>
      </li>)}
    </ol>}
    {sequence?.remaining !== 0 ? <fieldset className="space-y-3">
      <legend className="font-medium">{state} байх хугацаа</legend>
      {sequence && <p className="text-sm text-muted-foreground">{timeLabel(sequence.nextMinute)} цагаас {on ? "асна" : "унтарна"}.</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0 space-y-2"><span>Цаг</span><input ref={hoursInput} aria-label={`${state} цаг`} className="heater-input" type="number" min="0" max="23" step="1" value={duration.hours} onChange={event => { setDuration({ ...duration, hours: event.target.value }); setError(""); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addStep(); } }} /></label>
        <label className="min-w-0 space-y-2"><span>Минут</span><input aria-label={`${state} минут`} className="heater-input" type="number" min="0" max="59" step="1" value={duration.minutes} onChange={event => { setDuration({ ...duration, minutes: event.target.value }); setError(""); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addStep(); } }} /></label>
      </div>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={addStep}>{on ? "Асаалттай хугацаа нэмэх" : "Унтраалттай хугацаа нэмэх"}</button>
    </fieldset> : <p role="status" className="text-sm">Бүтэн 24 цагийн хуваарь бүрдлээ.</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {durations.length > 0 && <>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => update(start, durations.slice(0, -1))}>Сүүлийн алхмыг буцаах</button>
      <p className="text-sm text-muted-foreground">Хуваарь өдөр бүр давтана. Заасан цагаас бусад үед халаагуур унтарна.</p>
    </>}
  </section>;
}
