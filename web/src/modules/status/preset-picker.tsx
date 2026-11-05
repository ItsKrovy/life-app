import { HEATER_PRESETS, presetDailyOnMinutes, type HeaterPreset } from "./lib/heater-presets";

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours}h${rest ? ` ${rest}min` : ""}` : `${rest}min`;
}

export function HeaterPresetPicker({ presetId, onSelect }: {
  presetId: string | null;
  onSelect: (preset: HeaterPreset) => void;
}) {
  return <details open className="rounded-xl border p-4">
    <summary className="cursor-pointer font-semibold">10 heater presets</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">Level 1 is for milder days; level 3 is for the coldest days in each season. Every ON run is 45 minutes or less. All times use 15-minute steps.</p>
      <p className="text-sm text-muted-foreground">These are starting points to try, not guaranteed room temperatures. Try one for a day and move down if too hot or up if too cold. Gentle baseline uses short, frequent bursts to compare with longer cycles.</p>
      <p className="text-sm text-muted-foreground">Loading a preset replaces this draft. Save on this device to keep it. This page does not control the heater; set your timer to match.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {HEATER_PRESETS.map(preset => <button key={preset.id} type="button" aria-label={`Load ${preset.name}`} aria-pressed={presetId === preset.id}
          className={`space-y-1 rounded-lg border p-3 text-left text-sm ${presetId === preset.id ? "border-primary bg-muted" : "hover:bg-muted/50"}`}
          onClick={() => onSelect(preset)}>
          <span className="block font-semibold">{preset.name}</span>
          <span className="block text-muted-foreground">ON {duration(preset.onMinutes)} · OFF {duration(preset.offMinutes)}</span>
          <span className="block tabular-nums">{duration(presetDailyOnMinutes(preset))} ON per day</span>
        </button>)}
      </div>
    </div>
  </details>;
}
