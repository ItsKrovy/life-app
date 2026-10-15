import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PaceBanner } from "../components/PaceBanner";
import { createDefaultAppData, type AppData } from "../types";
import { buildSpendView as buildSnapshotView } from "./mobile-snapshot";
import { resetWindowPreview, resetSpendWindow } from "./reset-window";
import { spendPreview } from "./spend-preview";
import { recoveryDays, recoverySnapshot, spendBuffer, unusedDaysCoverToday } from "./stats";

const now = new Date("2026-10-15T12:00:00");
function buildSpendView(data: AppData, date: Date) {
  const view = buildSnapshotView(data, date);
  return { ...view, pace: { ...view.pace, start: view.pace.start ? new Date(view.pace.start) : null, end: date } };
}
function fixture() {
  const data = createDefaultAppData();
  data.revenue = {
    payday: 22, setupMode: "balance", spendFrom: "2026-09-26", endDate: "2026-10-22",
    entries: [{ id: "cycle", amount: 2345802, receivedOn: "2026-09-26", createdAt: "2026-09-26T00:00:00Z" }],
  };
  data.expenses = [{ id: "spend", amount: 1896482, category: "food", note: "", date: "2026-09-26", createdAt: "2026-09-26T01:00:00Z" }];
  data.budget.dailyLimit = 0;
  return data;
}

test("removing the hard limit keeps recovery at two days instead of judging past spend against cash left", () => {
  const data = fixture();
  const view = buildSpendView(data, now);
  assert.equal(view.dailyLimit, 56165);
  assert.equal(recoveryDays(view.leftover!.spent, view.leftover!.daysElapsed, view.dailyLimit), 14);
  const recovery = recoverySnapshot(view.pace, view.leftover, view.dailyLimit);
  assert.equal(recovery.recoveryDays, 2);
  assert.equal(recovery.dailyPlan, view.survival.baselineDaily);
  assert.equal(view.foresee[1].underLimit, false);
  assert.equal(view.foresee[2].underLimit, true);
  assert.equal(view.foresee[2].leftover, Math.round(recovery.dailyPlan * 22 - recovery.spent));
  assert.equal(resetWindowPreview(data, 0, now)!.recoveryDays, 2);
  assert.equal(spendPreview({ amount: 0, expenses: data.expenses, revenue: data.revenue, dailyLimit: view.dailyLimit, now }).recovery, 2);
  data.budget.dailyLimit = 100000;
  assert.deepEqual(buildSpendView(data, now).leftover, view.leftover);
  const tomorrow = buildSpendView(data, new Date("2026-10-16T12:00:00"));
  assert.equal(recoverySnapshot(tomorrow.pace, tomorrow.leftover, tomorrow.dailyLimit).recoveryDays, 1);
  assert.equal(tomorrow.leftover!.dailyPlan, view.leftover!.dailyPlan);
});

test("banner uses one window for average, totals, allowance, and recovery", () => {
  const view = buildSpendView(fixture(), now);
  // A different first-log window must never leak into the cycle warning.
  const pace = { ...view.pace, days: 23, average: 1896482 / 23 };
  const html = renderToStaticMarkup(createElement(PaceBanner, {
    todaySpend: 0, dailyLimit: view.dailyLimit, pace, buffer: view.leftover, daysLeft: 8,
  }));
  assert.match(html, /₮94,824\/day/);
  assert.match(html, /<strong>2 days<\/strong>/);
  assert.match(html, /over 20 days/);
  assert.match(html, /₮86,882\/day plan/);
  assert.match(html, /Assumes no further spending/);
  assert.doesNotMatch(html, /23 days|14 days|extends beyond/);
});

test("a clean reset clears recovery and later spending starts from the new plan", () => {
  const data = resetSpendWindow(fixture(), { paydayKeep: 0, now });
  const view = buildSpendView(data, now);
  assert.equal(recoverySnapshot(view.pace, view.leftover, view.dailyLimit).recoveryDays, 0);
  assert.equal(resetWindowPreview(data, 0, now)!.recoveryDays, 0);
});

test("a quieter tracking window cannot hide a deficit in the balance window", () => {
  const view = buildSpendView(fixture(), now);
  const quietPace = { ...view.pace, days: 100, average: 100, total: 10000 };
  const buffer = spendBuffer(300000, 100000, 2);
  assert.equal(unusedDaysCoverToday(120000, 100000, buffer, quietPace), false);
  const html = renderToStaticMarkup(createElement(PaceBanner, {
    todaySpend: 120000, dailyLimit: 100000, pace: quietPace, buffer, daysLeft: 1,
  }));
  assert.match(html, /<strong>1 day<\/strong>/);
  assert.match(html, /extends beyond this balance window/);
});

test("default daily budgets retain fixed-allowance recovery without a recorded balance", () => {
  const data = createDefaultAppData();
  data.budget.dailyLimit = 100000;
  data.expenses = [{ ...fixture().expenses[0], amount: 300000, date: "2026-10-15" }];
  const view = buildSpendView(data, now);
  assert.equal(view.dailyLimit, 100000);
  assert.equal(view.leftover!.dailyPlan, 100000);
  const firstDay = { ...view.pace, days: 1, total: 300000, average: 300000 };
  assert.equal(recoverySnapshot(firstDay, null, view.dailyLimit).recoveryDays, 2);
  const html = renderToStaticMarkup(createElement(PaceBanner, {
    todaySpend: 0, dailyLimit: 0, pace: view.pace, buffer: view.leftover,
  }));
  assert.match(html, /No spendable balance left/);
});
