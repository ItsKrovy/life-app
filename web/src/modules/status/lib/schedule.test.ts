import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyGrid, toggleHeatingSlot } from "./daily-grid";
import { defaultSchedule, heaterDayStart, heaterDaySummary, heaterStatus, normalizeSchedule } from "./schedule";
const start = Date.parse("2026-09-28T15:45:00Z");
const schedule = { ...defaultSchedule(), mode: "repeat" as const, startsAt: new Date(start).toISOString() };
test("30 minutes on, 150 off, including midnight and exact boundaries", () => {
  assert.equal(heaterStatus(schedule, start).label, "Халаагуур асаалттай");
  assert.equal(heaterStatus(schedule, start + 30 * 60000 - 1).on, true);
  assert.equal(heaterStatus(schedule, start + 30 * 60000).label, "150 минутын дараа халаагуур асна");
  assert.equal(heaterStatus(schedule, start + 160 * 60000).label, "20 минутын дараа халаагуур асна");
  assert.equal(heaterStatus(schedule, start + 180 * 60000).on, true);
  assert.equal(heaterStatus(schedule, start + 8 * 180 * 60000).on, true);
  assert.equal(heaterStatus(schedule, start - 1).label, "1 минутын дараа халаагуур асна");
});
test("paused, unconfigured, and invalid stored schedules", () => {
  assert.equal(heaterStatus(defaultSchedule(), start).nextAt, null);
  assert.equal(heaterStatus({ ...schedule, enabled: false }, start).label, "Халаагуурын хуваарь түр зогссон");
  assert.deepEqual(normalizeSchedule({ intervalMinutes: 0, onMinutes: -1, startsAt: "invalid" }), defaultSchedule());
});

test("daily mechanical toggles support irregular, overlapping and overnight ranges", () => {
  const daily = { ...defaultSchedule(), periods: [{ start: "23:45", end: "00:15" }, { start: "00:00", end: "00:30" }, { start: "07:10", end: "08:05" }] };
  const at = (time: string) => Date.parse(`2026-09-29T${time}:00+08:00`);
  assert.equal(heaterStatus(daily, at("00:14")).on, true);
  assert.equal(heaterStatus(daily, at("00:15")).on, true);
  assert.equal(heaterStatus(daily, at("00:30")).on, false);
  assert.equal(heaterStatus(daily, at("06:50")).label, "20 минутын дараа халаагуур асна");
  assert.equal(heaterStatus(daily, at("07:10")).on, true);
  assert.equal(heaterStatus(daily, at("08:05")).on, false);
});

const today = Date.parse("2026-09-29T12:00:00+08:00");
const midnight = Date.parse("2026-09-29T00:00:00+08:00");

test("daily totals merge overlaps and list OFF gaps in chronological order", () => {
  const daily = { ...defaultSchedule(), periods: [
    { start: "07:10", end: "08:05" },
    { start: "23:45", end: "00:15" },
    { start: "00:00", end: "00:30" },
    { start: "07:30", end: "08:00" },
  ] };
  assert.deepEqual(heaterDaySummary(daily, today), {
    dayStart: midnight, onMinutes: 100, offMinutes: 1340,
    periods: [
      { start: 0, end: 30, on: true },
      { start: 30, end: 430, on: false },
      { start: 430, end: 485, on: true },
      { start: 485, end: 1425, on: false },
      { start: 1425, end: 1440, on: true },
    ],
  });
  assert.equal(daily.periods[0].start, "07:10", "Computing a summary must not reorder saved ranges");
});

test("touching ranges merge, including full-day coverage and midnight endpoints", () => {
  const daily = { ...defaultSchedule(), periods: [{ start: "00:00", end: "12:00" }, { start: "12:00", end: "00:00" }] };
  assert.deepEqual(heaterDaySummary(daily, today), {
    dayStart: midnight, onMinutes: 1440, offMinutes: 0,
    periods: [{ start: 0, end: 1440, on: true }],
  });
  assert.deepEqual(heaterDaySummary({ ...daily, periods: [{ start: "23:00", end: "00:00" }] }, today)?.periods, [
    { start: 0, end: 1380, on: false }, { start: 1380, end: 1440, on: true },
  ]);
});

test("the last grid toggle can complete an all-day schedule using valid midnight ranges", () => {
  const { minutes } = dailyGrid([{ start: "00:00", end: "23:45" }]);
  const periods = toggleHeatingSlot(minutes, 23 * 60 + 45);
  const schedule = normalizeSchedule({ ...defaultSchedule(), periods });
  assert.equal(heaterDaySummary(schedule, today)?.onMinutes, 1440);
  assert.equal(heaterStatus(schedule, midnight).nextAt, null);
  assert.deepEqual(toggleHeatingSlot(dailyGrid(periods).minutes, 0), [{ start: "00:15", end: "00:00" }]);
});

test("paused and unconfigured schedules do not report scheduled heating", () => {
  assert.equal(heaterDaySummary(defaultSchedule(), today), null);
  assert.equal(heaterDaySummary({ ...schedule, startsAt: null }, today), null);
  assert.equal(heaterDaySummary({ ...schedule, intervalMinutes: 0 }, today), null);
  assert.equal(heaterDaySummary({ ...schedule, startsAt: "invalid" }, today), null);
  assert.deepEqual(heaterDaySummary({ ...schedule, enabled: false }, today), {
    dayStart: midnight, onMinutes: 0, offMinutes: 1440,
    periods: [{ start: 0, end: 1440, on: false }],
  });
});

test("repeating cycles total the actual calendar day and split overnight runs", () => {
  const summary = heaterDaySummary(schedule, today)!;
  assert.equal(summary.onMinutes, 240);
  assert.equal(summary.offMinutes, 1200);
  assert.deepEqual(summary.periods[0], { start: 0, end: 15, on: true });
  assert.deepEqual(summary.periods[1], { start: 15, end: 165, on: false });
  assert.deepEqual(summary.periods.at(-1), { start: 1425, end: 1440, on: true });
});

test("repeating cycles do not count runs before their first start", () => {
  const future = { ...schedule, startsAt: "2026-09-29T23:45:00+08:00" };
  assert.deepEqual(heaterDaySummary(future, today), {
    dayStart: midnight, onMinutes: 15, offMinutes: 1425,
    periods: [{ start: 0, end: 1425, on: false }, { start: 1425, end: 1440, on: true }],
  });
  assert.equal(heaterDaySummary({ ...future, startsAt: "2026-09-30T00:00:00+08:00" }, today)?.onMinutes, 0);
});

test("cycles longer than a day include carryover and exact midnight boundaries", () => {
  const long = { ...schedule, startsAt: "2026-09-28T12:00:00+08:00", intervalMinutes: 4320, onMinutes: 2160 };
  assert.equal(heaterDaySummary(long, today)?.onMinutes, 1440);
  assert.equal(heaterDaySummary(long, today + 86400000)?.onMinutes, 0);
  assert.equal(heaterDaySummary(long, today + 2 * 86400000)?.onMinutes, 720);
});

test("daily summary switches at Ulaanbaatar midnight regardless of device timezone", () => {
  assert.equal(heaterDayStart(Date.parse("2026-09-29T15:59:59.999Z")), midnight);
  assert.equal(heaterDayStart(Date.parse("2026-09-29T16:00:00Z")), midnight + 86400000);
});
