import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSchedule, heaterStatus, normalizeSchedule } from "./schedule";
const start = Date.parse("2026-09-28T15:45:00Z");
const schedule = { ...defaultSchedule(), mode: "repeat" as const, startsAt: new Date(start).toISOString() };
test("30 minutes on, 150 off, including midnight and exact boundaries", () => {
  assert.equal(heaterStatus(schedule, start).label, "Heater is on");
  assert.equal(heaterStatus(schedule, start + 30 * 60000 - 1).on, true);
  assert.equal(heaterStatus(schedule, start + 30 * 60000).label, "Heater will be on in 150min");
  assert.equal(heaterStatus(schedule, start + 160 * 60000).label, "Heater will be on in 20min");
  assert.equal(heaterStatus(schedule, start + 180 * 60000).on, true);
  assert.equal(heaterStatus(schedule, start + 8 * 180 * 60000).on, true);
  assert.equal(heaterStatus(schedule, start - 1).label, "Heater will be on in 1min");
});
test("paused, unconfigured, and invalid stored schedules", () => {
  assert.equal(heaterStatus(defaultSchedule(), start).nextAt, null);
  assert.equal(heaterStatus({ ...schedule, enabled: false }, start).label, "Heater schedule paused");
  assert.deepEqual(normalizeSchedule({ intervalMinutes: 0, onMinutes: -1, startsAt: "invalid" }), defaultSchedule());
});

test("daily mechanical toggles support irregular, overlapping and overnight ranges", () => {
  const daily = { ...defaultSchedule(), periods: [{ start: "23:45", end: "00:15" }, { start: "00:00", end: "00:30" }, { start: "07:10", end: "08:05" }] };
  const at = (time: string) => Date.parse(`2026-09-29T${time}:00+08:00`);
  assert.equal(heaterStatus(daily, at("00:14")).on, true);
  assert.equal(heaterStatus(daily, at("00:15")).on, true);
  assert.equal(heaterStatus(daily, at("00:30")).on, false);
  assert.equal(heaterStatus(daily, at("06:50")).label, "Heater will be on in 20min");
  assert.equal(heaterStatus(daily, at("07:10")).on, true);
  assert.equal(heaterStatus(daily, at("08:05")).on, false);
});
