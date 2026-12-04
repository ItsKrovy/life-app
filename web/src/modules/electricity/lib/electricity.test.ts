import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDateInTimeZone } from "../../../lib/timezone";
import { deleteReading, parseRegister, saveReading, seriesForDate } from "./readings";
import { createDefaultElectricityData, normalizeElectricityData, type ElectricityData } from "./types";
import { calculateUsage } from "./usage";
import { billingCycles } from "./billing";
import { reminderCalendar } from "./cycle-calendar";
import { applyElectricityBalance } from "@/modules/subscriptions/lib/electricity";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type SubscriptionsData } from "@/modules/subscriptions/lib/types";

const today = "2026-12-03";

test("started mid-cycle usage and subsequent full cycle match their own SMS invoices", () => {
  const jan15 = "2027-01-15";
  const dec15 = "2026-12-15";
  let meter = saveReading(createDefaultElectricityData(), { date: "2026-12-02", kwh: 450 }, jan15);
  const seriesId = meter.series[0].id;
  meter = saveReading(meter, { date: dec15, kwh: 800, seriesId, cycleEstimate: 700 }, jan15);
  meter = saveReading(meter, { date: "2026-12-24", kwh: 1050, seriesId }, jan15);
  let subscriptions: SubscriptionsData = { ...createDefaultSubscriptionsData(), bills: [{
    id: "power", name: "Electricity", amount: 100000, category: "Utilities", frequency: "monthly",
    nextDue: "2026-12-25", anchorDay: 25, paused: false, autopay: false, notes: "", electricityAccountCode: "1234",
  }] };
  function sms(balance: number, instant: string) {
    const date = new Date(instant);
    subscriptions = applyElectricityBalance(subscriptions, { accountCode: "1234", balance }, date, date).data;
  }
  sms(125000, "2026-12-21T02:00:00Z");
  const [progress, december] = billingCycles(meter, subscriptions, "2026-12-24");
  assert.deepEqual([progress.from, progress.to, progress.kwh, progress.status, progress.estimated, progress.billed],
    [dec15, "2026-12-24", 250, "in-progress", false, undefined]);
  assert.deepEqual([december.from, december.to, december.kwh, december.status, december.billed, december.estimate],
    ["2026-12-02", dec15, 350, "partial", 125000, 700]);

  subscriptions = recordPayment(subscriptions, "power", 125000, "2026-12-25", "2026-12-25");
  meter = saveReading(meter, { date: jan15, kwh: 1600, seriesId }, jan15);
  assert.deepEqual(billingCycles(meter, subscriptions, jan15).map(cycle => cycle.billed), [undefined, 125000]);
  sms(140000, "2027-01-21T02:00:00Z");
  sms(0, "2027-01-22T02:00:00Z");
  subscriptions = normalizeSubscriptionsData(JSON.parse(JSON.stringify(subscriptions)));
  const [january, previous] = billingCycles(meter, subscriptions, "2027-01-22");
  assert.deepEqual([january.from, january.to, january.kwh, january.status, january.billed, january.estimated],
    [dec15, jan15, 800, "full", 140000, false]);
  assert.equal(previous.billed, 125000);
});

test("a late reading splits estimated usage across the 15th and preserves the total", () => {
  const date = "2027-01-17";
  let meter = saveReading(createDefaultElectricityData(), { date: "2026-12-15", kwh: 800 }, date);
  meter = saveReading(meter, { date, kwh: 1130, seriesId: meter.series[0].id }, date);
  const cycles = billingCycles(meter, createDefaultSubscriptionsData(), date);
  assert.deepEqual(cycles.map(({ from, to, kwh, status, estimated }) => [from, to, Math.round(kwh), status, estimated]), [
    ["2027-01-15", date, 20, "in-progress", true],
    ["2026-12-15", "2027-01-15", 310, "full", true],
  ]);
  assert.equal(cycles.reduce((sum, cycle) => sum + cycle.kwh, 0), 330);
});

test("the reminder changes due month at 21:00 in Ulaanbaatar", () => {
  const before = reminderCalendar(new Date("2026-12-15T12:59:59Z"));
  assert.equal(before.due, "2026-11-15");
  assert.equal(before.next.toISOString(), "2026-12-15T13:00:00.000Z");
  const due = reminderCalendar(before.next);
  assert.equal(due.due, "2026-12-15");
  assert.equal(due.next.toISOString(), "2027-01-15T13:00:00.000Z");
});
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
