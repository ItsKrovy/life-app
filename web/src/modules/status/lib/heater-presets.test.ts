import test from "node:test";
import assert from "node:assert/strict";
import { HEATER_PRESETS, presetDailyOnMinutes, scheduleFromPreset } from "./heater-presets";
import { heaterDaySummary, heaterStatus, normalizeSchedule } from "./schedule";

test("ten distinct presets fit a daily timer and never run ON for more than 45 continuous minutes", () => {
  assert.equal(HEATER_PRESETS.length, 10);
  assert.equal(new Set(HEATER_PRESETS.map(preset => preset.id)).size, 10);
  assert.equal(new Set(HEATER_PRESETS.map(preset => `${preset.onMinutes}/${preset.offMinutes}`)).size, 10);
  const midnight = Date.parse("2026-11-05T00:00:00+08:00");
  for (const preset of HEATER_PRESETS) {
    const schedule = scheduleFromPreset(preset);
    assert.deepEqual(normalizeSchedule(schedule), schedule);
    assert.ok(preset.onMinutes <= 45 && preset.onMinutes >= 15, preset.name);
    assert.equal(preset.onMinutes % 15, 0);
    assert.equal(preset.offMinutes % 15, 0);
    assert.ok(preset.offMinutes > 0);
    assert.equal(1440 % (preset.onMinutes + preset.offMinutes), 0);
    const summary = heaterDaySummary(schedule, midnight)!;
    assert.equal(summary.onMinutes, presetDailyOnMinutes(preset), preset.name);
    // Walk two actual days, including the midnight join. Overlapping or touching
    // ranges must not accidentally turn several short bursts into a long run.
    let continuous = 0;
    for (let minute = 0; minute < 2880; minute++) {
      continuous = heaterStatus(schedule, midnight + minute * 60000).on ? continuous + 1 : 0;
      assert.ok(continuous <= 45, `${preset.name}: ${continuous} continuous ON minutes`);
    }
  }
});

test("colder levels increase daily heating and the gentle baseline offers shorter bursts", () => {
  let previous = 0;
  for (const season of ["spring", "autumn", "winter"]) {
    for (const level of [1, 2, 3]) {
      const preset = HEATER_PRESETS.find(item => item.id === `${season}-${level}`)!;
      const onMinutes = presetDailyOnMinutes(preset);
      assert.ok(onMinutes > previous, preset.name);
      previous = onMinutes;
    }
  }
  const gentle = HEATER_PRESETS.find(item => item.id === "gentle-baseline")!;
  const autumn = HEATER_PRESETS.find(item => item.id === "autumn-2")!;
  assert.equal(presetDailyOnMinutes(gentle), presetDailyOnMinutes(autumn));
  assert.ok(gentle.onMinutes < autumn.onMinutes);
  assert.ok(gentle.offMinutes < autumn.offMinutes);
});
