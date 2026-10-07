import { test } from "node:test";
import assert from "node:assert/strict";
import { spendPreview } from "./spend-preview";
import { createDefaultAppData } from "../types";

test("extra purchase reduces balance and adds recovery without mutating data", () => {
  const data = createDefaultAppData();
  data.revenue = { payday: 22, entries: [{ id: "balance", amount: 1000000, receivedOn: "2026-10-01", createdAt: "2026-10-01T00:00:00Z" }], spendFrom: "2026-10-01", endDate: "2026-10-10" };
  const before = structuredClone(data);
  const input = { expenses: data.expenses, revenue: data.revenue, dailyLimit: 100000, now: new Date("2026-10-01T12:00:00") };
  const baseline = spendPreview({ ...input, amount: 0 });
  const preview = spendPreview({ ...input, amount: 200000 });
  assert.equal(preview.today, 200000);
  assert.equal(preview.survival.remaining, baseline.survival.remaining - 200000);
  assert.equal(preview.survival.dailySurvival, 80000);
  assert.equal(preview.recovery, 1);
  assert.deepEqual(data, before);
});

test("missing setup and invalid amounts do not invent a balance", () => {
  const data = createDefaultAppData();
  for (const amount of [0, -100, NaN, Infinity]) {
    const preview = spendPreview({ amount, expenses: [], revenue: data.revenue, dailyLimit: 0, now: new Date("2026-10-01T12:00:00") });
    assert.equal(preview.today, 0);
    assert.equal(preview.survival.status, "no_setup");
  }
});

test("reset windows count the preview and new spending but exclude absorbed spending", () => {
  const data = createDefaultAppData();
  const now = new Date("2026-10-07T12:00:00");
  data.revenue = {
    payday: 22, entries: [{ id: "balance", amount: 1000000, receivedOn: "2026-10-01", createdAt: "2026-10-01T00:00:00Z" }],
    spendFrom: "2026-10-07", endDate: "2026-10-10", absorbedSpend: 100000,
    countSpendAfter: new Date("2026-10-07T10:00:00").toISOString(),
  };
  data.expenses = [
    { id: "old", amount: 100000, category: "other", note: "", date: "2026-10-07", createdAt: new Date("2026-10-07T09:00:00").toISOString() },
    { id: "new", amount: 50000, category: "other", note: "", date: "2026-10-07", createdAt: new Date("2026-10-07T11:00:00").toISOString() },
  ];
  const input = { expenses: data.expenses, revenue: data.revenue, dailyLimit: 100000, now };
  const baseline = spendPreview({ ...input, amount: 0 });
  const preview = spendPreview({ ...input, amount: 1000000 });
  assert.equal(preview.today, 1050000);
  assert.equal(preview.survival.remaining, baseline.survival.remaining - 1000000);
  assert.ok(preview.survival.remaining < 0);
});

test("scheduled spending reserves future purchases through the inclusive window end", () => {
  const data = createDefaultAppData();
  data.revenue = { payday: 22, entries: [{ id: "balance", amount: 1000000, receivedOn: "2026-10-01", createdAt: "2026-10-01T00:00:00Z" }], spendFrom: "2026-10-01", endDate: "2026-10-25" };
  const input = { amount: 100000, expenses: [], revenue: data.revenue, dailyLimit: 100000, now: new Date("2026-10-07T12:00:00") };
  const tomorrow = spendPreview({ ...input, schedule: { frequency: "once", startDate: "2026-10-08" } });
  assert.equal(tomorrow.today, 0);
  assert.equal(tomorrow.survival.remaining, 900000);
  const weekly = spendPreview({ ...input, schedule: { frequency: "weekly", startDate: "2026-10-07", weekday: 0 } });
  assert.deepEqual(weekly.dates, ["2026-10-11", "2026-10-18", "2026-10-25"]);
  assert.equal(weekly.total, 300000);
  assert.equal(weekly.survival.remaining, 700000);
  const daily = spendPreview({ ...input, schedule: { frequency: "daily", startDate: "2026-10-24" } });
  assert.deepEqual(daily.dates, ["2026-10-24", "2026-10-25"]);
  assert.equal(spendPreview({ ...input, schedule: { frequency: "once", startDate: "2026-10-26" } }).total, 0);
  assert.equal(spendPreview({ ...input, schedule: { frequency: "once", startDate: "2026-10-06" } }).validSchedule, false);
});
