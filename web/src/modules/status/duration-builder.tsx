import { useRef, useState } from "react";
import { buildDailySequence, sequenceTime } from "./lib/daily-sequence";

export type DurationDraft = { start: string; durations: number[] };

function durationLabel(minutes: number) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours}h${rest ? ` ${rest}min` : ""}` : `${rest}min`;
}

function timeLabel(minute: number) {
  return `${sequenceTime(minute)}${minute >= 1440 ? " (next day)" : ""}`;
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
  const state = on ? "ON" : "OFF";
  const duration = on ? onDuration : offDuration;
  const setDuration = on ? setOnDuration : setOffDuration;

  function update(nextStart: string, nextDurations: number[]) {
    setError("");
    onChange({ start: nextStart, durations: nextDurations });
  }

  function addStep() {
    const hours = Number(duration.hours), minutes = Number(duration.minutes);
    if (!Number.isInteger(hours) || hours < 0 || hours > 23 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59 || hours * 60 + minutes < 1) {
      setError("Enter at least 1 minute, using whole hours and 0–59 minutes.");
      return;
    }
    if (!sequence) {
      setError("Choose a valid first ON time.");
      return;
    }
    if (!buildDailySequence(start, [...durations, hours * 60 + minutes])) {
      setError(`Only ${durationLabel(sequence.remaining)} remain before this daily schedule starts again. Shorten this ${on ? "ON period" : "OFF gap"}.`);
      return;
    }
    update(start, [...durations, hours * 60 + minutes]);
    hoursInput.current?.focus();
  }

  return <section aria-label="Build schedule with durations" className="space-y-4 rounded-xl border bg-muted/20 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Build with durations</h3>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={onCancel}>Cancel builder</button>
    </div>
    <p className="text-sm text-muted-foreground">Start time → ON duration → OFF gap → ON duration, and so on. This replaces the daily periods when you save. Cancel keeps your previous periods.</p>
    <label className="block space-y-2"><span>First ON time (Ulaanbaatar)</span><input className="heater-input" type="time" required value={start} onChange={event => update(event.target.value, durations)} /></label>
    {sequence && sequence.steps.length > 0 && <ol aria-label="Schedule sequence" className="space-y-2">
      {sequence.steps.map((step, index) => <li key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-sm">
        <span className={`font-semibold ${step.on ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{step.on ? "ON" : "OFF"}</span>
        <span className="tabular-nums">{timeLabel(step.start)}–{timeLabel(step.end)}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{durationLabel(step.minutes)}</span>
      </li>)}
    </ol>}
    {sequence?.remaining !== 0 ? <fieldset className="space-y-3">
      <legend className="font-medium">How long should it stay {state}?</legend>
      {sequence && <p className="text-sm text-muted-foreground">{state} starts at {timeLabel(sequence.nextMinute)}.</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="min-w-0 space-y-2"><span>Hours</span><input ref={hoursInput} aria-label={`${state} hours`} className="heater-input" type="number" min="0" max="23" step="1" value={duration.hours} onChange={event => { setDuration({ ...duration, hours: event.target.value }); setError(""); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addStep(); } }} /></label>
        <label className="min-w-0 space-y-2"><span>Minutes</span><input aria-label={`${state} minutes`} className="heater-input" type="number" min="0" max="59" step="1" value={duration.minutes} onChange={event => { setDuration({ ...duration, minutes: event.target.value }); setError(""); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addStep(); } }} /></label>
      </div>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={addStep}>Add {state} {on ? "period" : "gap"}</button>
    </fieldset> : <p role="status" className="text-sm">Your 24-hour sequence is complete.</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {durations.length > 0 && <>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => update(start, durations.slice(0, -1))}>Undo last step</button>
      <p className="text-sm text-muted-foreground">The schedule repeats daily. Outside the ON periods you add, the heater stays OFF. The next duration is added only when you press Add.</p>
    </>}
  </section>;
}
