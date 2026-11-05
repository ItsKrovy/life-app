import { sequenceTime } from "./daily-sequence";
import { defaultSchedule, type HeaterSchedule } from "./schedule";

export type HeaterPreset = {
  id: string;
  name: string;
  onMinutes: number;
  offMinutes: number;
};

// Comfort experiments, not temperature targets. Every cycle fits a 24-hour
// timer, uses 15-minute increments, and keeps each continuous ON run <= 45 min.
export const HEATER_PRESETS: readonly HeaterPreset[] = [
  { id: "gentle-baseline", name: "Gentle baseline", onMinutes: 15, offMinutes: 45 },
  { id: "spring-1", name: "Spring level 1", onMinutes: 15, offMinutes: 345 },
  { id: "spring-2", name: "Spring level 2", onMinutes: 15, offMinutes: 165 },
  { id: "spring-3", name: "Spring level 3", onMinutes: 15, offMinutes: 105 },
  { id: "autumn-1", name: "Autumn level 1", onMinutes: 30, offMinutes: 150 },
  { id: "autumn-2", name: "Autumn level 2", onMinutes: 30, offMinutes: 90 },
  { id: "autumn-3", name: "Autumn level 3", onMinutes: 30, offMinutes: 60 },
  { id: "winter-1", name: "Winter level 1", onMinutes: 30, offMinutes: 30 },
  { id: "winter-2", name: "Winter level 2", onMinutes: 30, offMinutes: 15 },
  { id: "winter-3", name: "Winter level 3", onMinutes: 45, offMinutes: 15 },
];

export function presetDailyOnMinutes(preset: HeaterPreset) {
  return 1440 / (preset.onMinutes + preset.offMinutes) * preset.onMinutes;
}

export function scheduleFromPreset(preset: HeaterPreset): HeaterSchedule {
  const periods: HeaterSchedule["periods"] = [];
  const cycle = preset.onMinutes + preset.offMinutes;
  // 01:00 Ulaanbaatar, repeating over the entire day, including midnight.
  for (let elapsed = 0; elapsed < 1440; elapsed += cycle) {
    periods.push({ start: sequenceTime(60 + elapsed), end: sequenceTime(60 + elapsed + preset.onMinutes) });
  }
  return { ...defaultSchedule(), periods };
}
