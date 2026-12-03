import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDateInTimeZone } from "../../../lib/timezone";
import { deleteReading, parseRegister, saveReading, seriesForDate } from "./readings";
import { createDefaultElectricityData, normalizeElectricityData, type ElectricityData } from "./types";
import { calculateUsage } from "./usage";

const today = "2026-12-03";
function add(data: ElectricityData, date: string, kwh: number, newBaseline = false) {
  return saveReading(data, { date, kwh, newBaseline, seriesId: seriesForDate(data.series, date)?.id }, today);
}

test("the first reading is a baseline and the calendar day uses Ulaanbaatar", () => {
  const empty = createDefaultElectricityData();
  assert.equal(calendarDateInTimeZone(undefined, new Date("2026-12-02T16:00:00Z")), today);
  assert.deepEqual(calculateUsage(empty, today).monthly, []);
  assert.equal(parseRegister("1234,56"), 1234.56);
  const baseline = add(empty, today, 1234.56);
  assert.equal(baseline.series[0].readings[0].kwh, 1234.56);
  assert.deepEqual(normalizeElectricityData(JSON.parse(JSON.stringify(baseline))), baseline);
  assert.equal(calculateUsage(baseline, today).average, undefined);
  assert.throws(() => add(baseline, "2026-12-04", 1234.56), /огноо/);
  assert.throws(() => add(baseline, "2026-02-30", 1234.56), /огноо/);
  assert.throws(() => parseRegister("-1"), /оруулна уу/);
  assert.throws(() => parseRegister(""), /оруулна уу/);
});

test("irregular intervals are weighted by covered days, including zero-use days", () => {
  let data = add(createDefaultElectricityData(), "2026-01-27", 100.5);
  data = add(data, "2026-01-30", 130.5);
  data = add(data, "2026-02-16", 130.5);
  assert.deepEqual(calculateUsage(data, today).latest, { from: "2026-01-30", to: "2026-02-16", days: 17, kwh: 0 });
  data = add(data, "2026-03-08", 190.5);
  const usage = calculateUsage(data, today);
  assert.deepEqual(usage.latest, { from: "2026-02-16", to: "2026-03-08", days: 20, kwh: 60 });
  assert.deepEqual(usage.average, { from: "2026-01-27", to: "2026-03-08", days: 40, kwh: 90, kwhPerDay: 2.25 });
  assert.deepEqual(usage.monthly, [
    { month: "2026-03", days: 31, coveredDays: 7, kwh: 21, estimated: true },
    { month: "2026-02", days: 28, coveredDays: 28, kwh: 39, estimated: true },
    { month: "2026-01", days: 31, coveredDays: 5, kwh: 30, estimated: true },
  ]);
  assert.equal(usage.highest?.month, "2026-02");
});

test("backdated inserts and date edits validate both neighbors and require explicit editing", () => {
  let data = add(createDefaultElectricityData(), "2026-11-01", 10);
  data = add(data, "2026-11-10", 20);
  assert.throws(() => add(data, "2026-11-05", 9), /шинэ цуваа/);
  assert.throws(() => add(data, "2026-11-05", 21), /дараагийн заалт/);
  data = add(data, "2026-11-05", 15.25);
  assert.throws(() => add(data, "2026-11-05", 15.5), /Хадгалсан заалтыг засна уу/);

  const [{ id: seriesId, readings: [, original] }] = data.series;
  const edit = (date: string, kwh: number) => saveReading(data, { date, kwh, seriesId, original }, today);
  assert.throws(() => edit("2026-11-09", 21), /дараагийн заалт/);
  assert.throws(() => edit("2026-11-02", 9), /шинэ цуваа/);
  assert.throws(() => edit("2026-11-10", 20), /Хадгалсан заалтыг засна уу/);
  data = edit("2026-11-04", 20);
  assert.equal(data.series[0].readings[1].id, original.id);
  assert.equal(calculateUsage(data, today).latest?.kwh, 0);
  assert.throws(() => edit("2026-11-03", 11), /өөрчлөгдсөн/);
  data = deleteReading(data, seriesId, data.series[0].readings[1]);
  assert.equal(calculateUsage(data, today).latest?.days, 9);
});

test("a backdated reset splits the series and skips the gap between meters", () => {
  let data = add(createDefaultElectricityData(), "2026-09-01", 100);
  data = add(data, "2026-09-10", 120);
  data = add(data, "2026-11-15", 140);
  assert.throws(() => add(data, "2026-11-12", 3), /шинэ цуваа/);
  assert.throws(() => add(data, "2026-11-12", 141, true), /дараагийн заалт/);
  data = add(data, "2026-11-12", 3, true);
  const usage = calculateUsage(data, today);
  assert.deepEqual(usage.average, { from: "2026-09-01", to: "2026-11-15", days: 12, kwh: 157, kwhPerDay: 157 / 12 });
  assert.deepEqual(usage.monthly.map(month => month.coveredDays), [3, 0, 9]);
  assert.deepEqual(usage.latest, { from: "2026-11-12", to: "2026-11-15", days: 3, kwh: 137 });
  const [old, current] = data.series;
  assert.throws(() => saveReading(data, { date: "2026-11-13", kwh: 135, seriesId: old.id }, today), /хязгаар/);
  data = deleteReading(data, current.id, current.readings[0]);
  assert.equal(calculateUsage(data, today).average?.kwh, 20);
});

test("a final reading and new baseline can share a date across series", () => {
  let data = add(createDefaultElectricityData(), "2026-09-01", 100);
  data = add(data, "2026-09-10", 120);
  data = add(data, "2026-09-10", 2, true);
  data = add(data, "2026-09-11", 6);
  assert.equal(seriesForDate(data.series, "2026-09-10").readings[0].kwh, 2);
  assert.doesNotThrow(() => normalizeElectricityData(data));
  assert.equal(calculateUsage(data, today).average?.kwh, 24);
  assert.equal(calculateUsage(data, today).average?.days, 10);
});

test("highest use requires full coverage and annual totals require all 12 preceding calendar months", () => {
  let data = add(createDefaultElectricityData(), "2023-12-31", 100);
  data = add(data, "2024-01-01", 1000);
  data = add(data, "2024-11-01", 1305);
  const january2025 = "2025-01-04";
  const partial = calculateUsage(data, january2025);
  assert.equal(partial.year.kwh, undefined);
  assert.equal(partial.year.coveredMonths, 10);
  assert.equal(partial.highest?.kwh, 31);
  const february = partial.monthly.find(month => month.month === "2024-02");
  assert.equal(february?.coveredDays, 29);
  assert.equal(february?.estimated, true);

  data = add(data, "2024-12-01", 1375);
  data = add(data, "2025-01-01", 1375);
  const complete = calculateUsage(data, january2025);
  assert.deepEqual(complete.year, { from: "2024-01", to: "2024-12", coveredMonths: 12, kwh: 375, estimated: true });
  assert.equal(complete.highest?.month, "2024-11");
  assert.equal(complete.highest?.estimated, false);
  assert.equal(complete.monthly.find(month => month.month === "2024-12")?.kwh, 0);
  assert.equal(calculateUsage(data, "2025-02-01").year.kwh, undefined);
});
