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
  { id: "gentle-baseline", name: "Нам горим", onMinutes: 15, offMinutes: 45 },
  { id: "spring-1", name: "Хавар · 1-р түвшин", onMinutes: 15, offMinutes: 345 },
  { id: "spring-2", name: "Хавар · 2-р түвшин", onMinutes: 15, offMinutes: 165 },
  { id: "spring-3", name: "Хавар · 3-р түвшин", onMinutes: 15, offMinutes: 105 },
  { id: "autumn-1", name: "Намар · 1-р түвшин", onMinutes: 30, offMinutes: 150 },
  { id: "autumn-2", name: "Намар · 2-р түвшин", onMinutes: 30, offMinutes: 90 },
  { id: "autumn-3", name: "Намар · 3-р түвшин", onMinutes: 30, offMinutes: 60 },
  { id: "winter-1", name: "Өвөл · 1-р түвшин", onMinutes: 30, offMinutes: 30 },
  { id: "winter-2", name: "Өвөл · 2-р түвшин", onMinutes: 30, offMinutes: 15 },
  { id: "winter-3", name: "Өвөл · 3-р түвшин", onMinutes: 45, offMinutes: 15 },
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
