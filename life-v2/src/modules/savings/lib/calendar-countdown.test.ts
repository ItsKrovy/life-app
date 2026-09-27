import assert from "node:assert/strict";
import test from "node:test";
import { format } from "date-fns";
import {
  calculateCalendarCountdown,
  calendarDuration,
  formatCalendarDuration,
  targetDateAtAge,
  todayInTimeZone,
} from "./calendar-countdown";
import { dateAtAge } from "./calc";

test("tomorrow is one day remaining and today is day zero", () => {
  const result = calculateCalendarCountdown("2026-09-27", "2000-09-28", 26);
  assert.deepEqual(result, {
    status: "future",
    targetDate: "2026-09-28",
    daysRemaining: 1,
    duration: { years: 0, months: 0, days: 1 },
  });
});

test("today is reached and a past target never returns a negative countdown", () => {
  assert.equal(calculateCalendarCountdown("2026-09-27", "2000-09-27", 26).status, "reached");
  assert.deepEqual(calculateCalendarCountdown("2026-09-27", "2000-09-26", 26), {
    status: "past",
    targetDate: "2026-09-26",
    daysRemaining: 0,
    duration: { years: 0, months: 0, days: 0 },
  });
});

test("month-end arithmetic clamps and still preserves the exact day total", () => {
  const result = calculateCalendarCountdown("2024-01-31", "2000-03-01", 24);
  assert.equal(result.status, "future");
  if (result.status !== "future") return;
  assert.equal(result.daysRemaining, 30);
  assert.deepEqual(result.duration, { years: 0, months: 1, days: 1 });
});

test("leap-day birthdays clamp to February 28 in non-leap target years", () => {
  assert.equal(targetDateAtAge("2000-02-29", 25), "2025-02-28");
  assert.equal(format(dateAtAge("2000-02-29", 25), "yyyy-MM-dd"), "2025-02-28");
  assert.deepEqual(calendarDuration("2024-02-29", "2025-02-28"), {
    years: 1,
    months: 0,
    days: 0,
  });
});

test("year boundaries are calendar-day based", () => {
  const result = calculateCalendarCountdown("2026-12-31", "2000-01-01", 27);
  assert.equal(result.status, "future");
  if (result.status !== "future") return;
  assert.equal(result.daysRemaining, 1);
  assert.deepEqual(result.duration, { years: 0, months: 0, days: 1 });
});

test("Mongolia date rolls over at 16:00 UTC", () => {
  assert.equal(todayInTimeZone("Asia/Ulaanbaatar", new Date("2026-09-27T15:59:59.999Z")), "2026-09-27");
  assert.equal(todayInTimeZone("Asia/Ulaanbaatar", new Date("2026-09-27T16:00:00.000Z")), "2026-09-28");
});

test("missing or invalid targets are explicit", () => {
  assert.deepEqual(calculateCalendarCountdown("2026-09-27", "", 55), {
    status: "missing",
    targetDate: null,
  });
  assert.deepEqual(calculateCalendarCountdown("2026-09-27", "2026-02-30", 55), {
    status: "missing",
    targetDate: null,
  });
});

test("duration wording omits empty units and pluralizes", () => {
  assert.equal(formatCalendarDuration({ years: 1, months: 0, days: 1 }), "1 year and 1 day");
  assert.equal(formatCalendarDuration({ years: 2, months: 3, days: 4 }), "2 years, 3 months, and 4 days");
});
