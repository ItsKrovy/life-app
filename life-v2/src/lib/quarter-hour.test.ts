import { test } from "node:test";
import assert from "node:assert/strict";
import { nextQuarterHour, isQuarterHourWindow, scheduleQuarterHours } from "./quarter-hour";

test("schedule aligns to the clock, including hour and midnight rollover", () => {
  for (const [input, expected] of [
    ["2026-09-30T00:09:00Z", "2026-09-30T00:15:00Z"],
    ["2026-09-30T00:15:00Z", "2026-09-30T00:30:00Z"],
    ["2026-09-30T00:44:59Z", "2026-09-30T00:45:00Z"],
    ["2026-09-30T23:59:59Z", "2026-10-01T00:00:00Z"],
  ]) assert.equal(nextQuarterHour(Date.parse(input)), Date.parse(expected));
});

test("opening or resuming away from a boundary does not cause a request", () => {
  assert.equal(isQuarterHourWindow(Date.parse("2026-09-30T00:09:00Z")), false);
  assert.equal(isQuarterHourWindow(Date.parse("2026-09-30T00:24:00Z")), false);
  assert.equal(isQuarterHourWindow(Date.parse("2026-09-30T00:15:20Z")), true);
});

test("timer fires at a boundary, skips suspended ticks, and cleans up", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-09-30T00:09:00Z") });
  let calls = 0;
  const stop = scheduleQuarterHours(() => { calls++; });
  assert.equal(calls, 0);
  t.mock.timers.tick(6 * 60_000);
  assert.equal(calls, 1);
  // A suspended tab executes its pending :30 callback at :39. No catch-up GET.
  t.mock.timers.tick(24 * 60_000);
  assert.equal(calls, 1);
  t.mock.timers.tick(6 * 60_000);
  assert.equal(calls, 2);
  stop();
  t.mock.timers.tick(15 * 60_000);
  assert.equal(calls, 2);
});
