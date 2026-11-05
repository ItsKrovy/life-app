import assert from "node:assert/strict";
import test from "node:test";
import { buildDailySequence } from "./daily-sequence";
import { defaultSchedule, heaterDaySummary, heaterStatus, normalizeSchedule } from "./schedule";

test("alternating durations produce the user's daily ranges in the existing shared format", () => {
  const sequence = buildDailySequence("01:00", [45, 75, 45])!;
  assert.deepEqual(sequence.periods, [{ start: "01:00", end: "01:45" }, { start: "03:00", end: "03:45" }]);
  const schedule = normalizeSchedule({ ...defaultSchedule(), periods: sequence.periods });
  assert.equal(heaterDaySummary(schedule, 0)?.onMinutes, 90);
  assert.equal(heaterStatus(schedule, Date.parse("2026-11-05T01:45:00+08:00")).on, false);
  assert.equal(heaterStatus(schedule, Date.parse("2026-11-05T03:00:00+08:00")).on, true);
});

test("overnight sequences wrap times while tracking the next day and the 24-hour limit", () => {
  const sequence = buildDailySequence("23:30", [45, 75, 45])!;
  assert.deepEqual(sequence.periods, [{ start: "23:30", end: "00:15" }, { start: "01:30", end: "02:15" }]);
  assert.equal(sequence.nextMinute, 1575);
  assert.equal(sequence.remaining, 1275);
  assert.equal(sequence.steps[1].start, 1455);
  assert.equal(buildDailySequence("23:30", [45, 1395])?.remaining, 0);
  assert.equal(buildDailySequence("23:30", [45, 1395, 1]), null);
  assert.equal(buildDailySequence("01:00", [1440]), null);
});

test("invalid starts and durations cannot create partial or truncated schedules", () => {
  for (const start of ["", "1:00", "24:00", "01:60", "invalid"]) assert.equal(buildDailySequence(start, [45]), null);
  for (const duration of [0, -1, 0.5, NaN, Infinity, 1441]) assert.equal(buildDailySequence("01:00", [45, duration]), null);
  assert.deepEqual(buildDailySequence("00:00", [])?.periods, []);
});
