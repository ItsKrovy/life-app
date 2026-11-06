import assert from "node:assert/strict";
import { test } from "node:test";
import { latestCompletedWeek, ordinalWeekdayLastMonth, reportPeriod, shiftDate } from "./periods";

test("scheduled report excludes Monday morning and follows local date around UTC midnight", () => {
  const p = reportPeriod("scheduled", new Date("2026-11-09T01:30:00Z"), "Asia/Ulaanbaatar");
  assert.deepEqual(p.completed, { start: "2026-11-02", endExclusive: "2026-11-09" });
  assert.deepEqual(p.previous, { start: "2026-10-26", endExclusive: "2026-11-02" });
  assert.deepEqual(p.month, { start: "2026-10-05", endExclusive: "2026-10-12" });
  assert.equal(latestCompletedWeek(new Date("2026-11-08T16:00:00Z"), "Asia/Ulaanbaatar"), "2026-11-02");
  assert.equal(latestCompletedWeek(new Date("2026-11-08T15:59:59Z"), "Asia/Ulaanbaatar"), "2026-10-26");
});
test("manual requests start on the same weekday last week for all seven days", () => {
  for (let day = 0; day < 7; day++) {
    const today = shiftDate("2026-11-02", day), now = new Date(`${today}T07:00:00Z`);
    const p = reportPeriod("manual", now, "Asia/Ulaanbaatar");
    assert.equal(p.start, shiftDate(today, -7));
    assert.equal(p.completed.endExclusive, today);
    assert.equal(p.endExclusive, shiftDate(today, 1));
    assert.equal(p.cutoff, now.toISOString());
    assert.equal(new Date(p.start).getUTCDay(), new Date(today).getUTCDay());
  }
});
test("month policy handles leap years, year boundaries, missing fifth weekdays, and crossing months", () => {
  assert.equal(ordinalWeekdayLastMonth("2026-03-30"), null);
  assert.deepEqual(ordinalWeekdayLastMonth("2026-01-05"), { start: "2025-12-01", endExclusive: "2025-12-08" });
  assert.deepEqual(ordinalWeekdayLastMonth("2024-03-04"), { start: "2024-02-05", endExclusive: "2024-02-12" });
  assert.equal(shiftDate("2024-03-01", -1), "2024-02-29");
  assert.equal(ordinalWeekdayLastMonth("2026-11-30"), null);
});
test("calendar subtraction also works across DST changes", () => {
  const p = reportPeriod("manual", new Date("2026-11-02T18:00:00Z"), "America/New_York");
  assert.equal(p.start, "2026-10-26");
  assert.equal(p.completed.endExclusive, "2026-11-02");
});
