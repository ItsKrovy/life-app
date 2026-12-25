import assert from "node:assert/strict";
import { addDays } from "date-fns";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PaceBanner } from "../components/PaceBanner";
import { createDefaultAppData, type AppData } from "../types";
import { buildSpendView as buildSnapshotView } from "./mobile-snapshot";
import { resetWindowPreview, resetSpendWindow } from "./reset-window";
import { spendPreview } from "./spend-preview";
import {
  billFundingWindow,
  cashRecoveryDeficit,
  cycleSpendBuffer,
  futurePlannedCash,
  recoveryDays,
  recoverySnapshot,
  spendBuffer,
  unusedDaysCoverToday,
} from "./stats";

const now = new Date("2026-10-15T12:00:00");
function buildSpendView(data: AppData, date: Date) {
  const view = buildSnapshotView(data, date);
  return {
    ...view,
    pace: {
      ...view.pace,
      start: view.pace.start ? new Date(view.pace.start) : null,
      end: date,
    },
  };
}
function fixture() {
  const data = createDefaultAppData();
  data.revenue = {
    payday: 23,
    setupMode: "balance",
    spendFrom: "2026-09-26",
    endDate: "2026-10-23",
    entries: [
      {
        id: "cycle",
        amount: 2345802,
        receivedOn: "2026-09-26",
        createdAt: "2026-09-26T00:00:00Z",
      },
    ],
  };
  data.expenses = [
    {
      id: "spend",
      amount: 1896482,
      category: "food",
      note: "",
      date: "2026-09-26",
      createdAt: "2026-09-26T01:00:00Z",
    },
  ];
  data.budget.dailyLimit = 0;
  return data;
}

test("removing the hard limit keeps recovery at two days instead of judging past spend against cash left", () => {
  const data = fixture();
  const view = buildSpendView(data, now);
  assert.equal(view.survival.dailySurvival, 56165);
  assert.equal(view.dailyLimit, 86881);
  assert.equal(
    recoveryDays(
      view.leftover!.spent,
      view.leftover!.daysElapsed,
      view.survival.dailySurvival,
    ),
    14,
  );
  const recovery = recoverySnapshot(view.pace, view.leftover, view.dailyLimit);
  assert.equal(recovery.recoveryDays, 2);
  assert.equal(recovery.dailyPlan, view.survival.baselineDaily);
  assert.equal(view.foresee[1].underLimit, false);
  assert.equal(view.foresee[2].underLimit, true);
  assert.equal(
    view.foresee[2].leftover,
    Math.round(recovery.dailyPlan * 22 - recovery.spent),
  );
  assert.equal(resetWindowPreview(data, 0, now)!.recoveryDays, 2);
  assert.equal(
    spendPreview({
      amount: 0,
      expenses: data.expenses,
      revenue: data.revenue,
      dailyLimit: view.dailyLimit,
      now,
    }).recovery,
    2,
  );
  data.budget.dailyLimit = 100000;
  assert.deepEqual(buildSpendView(data, now).leftover, view.leftover);
  const tomorrow = buildSpendView(data, new Date("2026-10-16T12:00:00"));
  assert.equal(
    recoverySnapshot(tomorrow.pace, tomorrow.leftover, tomorrow.dailyLimit)
      .recoveryDays,
    1,
  );
  assert.equal(tomorrow.leftover!.dailyPlan, view.leftover!.dailyPlan);
});

test("banner uses one window for average, totals, allowance, and recovery", () => {
  const view = buildSpendView(fixture(), now);
  // A different first-log window must never leak into the cycle warning.
  const pace = { ...view.pace, days: 23, average: 1896482 / 23 };
  const html = renderToStaticMarkup(
    createElement(PaceBanner, {
      todaySpend: 0,
      dailyLimit: view.dailyLimit,
      pace,
      buffer: view.leftover,
      daysLeft: 8,
    }),
  );
  assert.match(html, /Өдрийн дундаж зарлага ₮94,824/);
  assert.match(html, /<strong>2 хоног<\/strong>/);
  assert.match(html, /20 хоногт/);
  assert.match(html, /өдрийн ₮86,881-ийн төсвөөр/);
  assert.match(html, /Нэмэлт зарлага гарвал хэтрэлтийг нөхөх хугацаа уртасна/);
  assert.doesNotMatch(html, /23 хоног|14 хоног|extends beyond/);
});

test("a clean reset clears recovery and later spending starts from the new plan", () => {
  const data = resetSpendWindow(fixture(), { paydayKeep: 0, now });
  const view = buildSpendView(data, now);
  assert.equal(
    recoverySnapshot(view.pace, view.leftover, view.dailyLimit).recoveryDays,
    0,
  );
  assert.equal(resetWindowPreview(data, 0, now)!.recoveryDays, 0);
});

test("a quieter tracking window cannot hide a deficit in the balance window", () => {
  const view = buildSpendView(fixture(), now);
  const quietPace = { ...view.pace, days: 100, average: 100, total: 10000 };
  const buffer = spendBuffer(300000, 100000, 2);
  assert.equal(unusedDaysCoverToday(120000, 100000, buffer, quietPace), false);
  const html = renderToStaticMarkup(
    createElement(PaceBanner, {
      todaySpend: 120000,
      dailyLimit: 100000,
      pace: quietPace,
      buffer,
      daysLeft: 1,
    }),
  );
  assert.match(html, /<strong>1 хоног<\/strong>/);
  assert.match(html, /Хэтрэлтийг нөхөхөд төсвийн үлдсэн хугацаа хүрэлцэхгүй/);
});

test("default daily budgets retain fixed-allowance recovery without a recorded balance", () => {
  const data = createDefaultAppData();
  data.budget.dailyLimit = 100000;
  data.expenses = [
    { ...fixture().expenses[0], amount: 300000, date: "2026-10-15" },
  ];
  const view = buildSpendView(data, now);
  assert.equal(view.dailyLimit, 100000);
  assert.equal(view.leftover!.dailyPlan, 100000);
  const firstDay = { ...view.pace, days: 1, total: 300000, average: 300000 };
  assert.equal(
    recoverySnapshot(firstDay, null, view.dailyLimit).recoveryDays,
    2,
  );
  const html = renderToStaticMarkup(
    createElement(PaceBanner, {
      todaySpend: 0,
      dailyLimit: 0,
      pace: view.pace,
      buffer: view.leftover,
    }),
  );
  assert.match(html, /Зарцуулах мөнгө үлдээгүй байна/);
});

function cashLimitedFixture() {
  const data = createDefaultAppData();
  data.revenue = {
    payday: 24,
    setupMode: "balance",
    spendFrom: "2026-10-23",
    endDate: "2026-11-24",
    entries: [
      {
        id: "cycle",
        amount: 2_157_008,
        receivedOn: "2026-10-23",
        createdAt: "2026-10-23T00:00:00Z",
      },
    ],
  };
  data.expenses = [
    {
      id: "spend",
      amount: 1_788_865,
      category: "food",
      note: "",
      date: "2026-10-23",
      createdAt: "2026-10-23T01:00:00Z",
    },
    // These labels remove spending, but the bank has not returned the cash.
    {
      id: "bet",
      amount: 304_143,
      category: "other",
      note: "",
      date: "2026-10-23",
      createdAt: "2026-10-23T02:00:00Z",
      bet: { odds: 2, status: "pending", updatedAt: "2026-10-23T02:00:00Z" },
    },
  ];
  return data;
}

test("64k over 11 remaining days cannot recover in five days against a 67,407/day plan", () => {
  const date = new Date("2026-11-13T12:00:00");
  const data = cashLimitedFixture();
  const view = buildSpendView(data, date);
  const buffer = view.leftover!;
  const recovery = recoverySnapshot(view.pace, buffer, view.dailyLimit);
  assert.equal(view.survival.remaining, 64_000);
  assert.equal(view.survival.daysLeft, 11);
  assert.equal(buffer.daysElapsed, 22);
  assert.equal(Math.round(buffer.dailyPlan), 67_407);
  assert.equal(recovery.spendingDeficit, 305_922);
  assert.equal(
    recoveryDays(buffer.spent, buffer.daysElapsed, buffer.dailyPlan),
    5,
  );
  assert.equal(recovery.cashDeficit, 610_065);
  assert.equal(recovery.recoveryDays, 10);
  assert.equal(resetWindowPreview(data, 0, date)!.recoveryDays, 10);
  assert.equal(
    spendPreview({
      amount: 0,
      expenses: data.expenses,
      revenue: data.revenue,
      dailyLimit: view.dailyLimit,
      now: date,
    }).recovery,
    10,
  );
  assert.equal(
    billFundingWindow(
      { ...view.survival, endDate: new Date("2026-11-23T12:00:00") },
      buffer,
      date,
    )!.recoveryDeficit,
    recovery.cashDeficit,
  );
  const html = renderToStaticMarkup(
    createElement(PaceBanner, {
      todaySpend: 0,
      dailyLimit: view.dailyLimit,
      pace: view.pace,
      buffer,
      daysLeft: 11,
    }),
  );
  assert.match(html, /<strong>10 хоног<\/strong>/);
  assert.match(html, /₮610,065 дутуу/);
  assert.match(html, /Зарлага гаргахгүй байсан ч дансны үлдэгдэл нэмэгдэхгүй/);
});

test("Foresee reserves future planned cash and agrees with each fresh daily snapshot", () => {
  const date = new Date("2026-11-13T12:00:00");
  const data = cashLimitedFixture();
  const view = buildSpendView(data, date);
  assert.equal(view.foresee.length, 11);
  for (const [index, point] of view.foresee.entries()) {
    const fresh = buildSpendView(data, addDays(date, index));
    assert.equal(point.remaining, 64_000);
    assert.equal(point.leftover, fresh.canSpend);
    assert.equal(point.cashDeficit, fresh.leftover!.cashDeficit);
    assert.equal(
      recoverySnapshot(fresh.pace, fresh.leftover, fresh.dailyLimit)
        .recoveryDays,
      10 - index,
    );
    assert.equal(point.underLimit, index === 10);
    assert.ok(
      point.leftover <=
        Math.max(
          0,
          point.remaining -
            futurePlannedCash(view.leftover!.dailyPlan, point.daysLeft),
        ),
    );
    assert.equal(point.leftover, index === 10 ? 64_000 : 0);
  }
});

test("a quiet spending average cannot claim unused days cover a cash shortfall", () => {
  const buffer = spendBuffer(100_000, 67_406.5, 22, 64_000, undefined, 11);
  const pace = {
    start: now,
    end: now,
    days: 22,
    total: 100_000,
    average: 100_000 / 22,
    allowed: buffer.expected,
    overBudget: 0,
  };
  assert.equal(unusedDaysCoverToday(7_000, 64_000 / 11, buffer, pace), false);
  assert.equal(recoverySnapshot(pace, buffer, 64_000 / 11).recoveryDays, 10);
});

test("a depleted cash balance reports recovery beyond the end and resets cleanly", () => {
  const date = new Date("2026-11-13T12:00:00");
  const data = cashLimitedFixture();
  const preview = spendPreview({
    amount: 64_001,
    expenses: data.expenses,
    revenue: data.revenue,
    dailyLimit: 64_000 / 11,
    now: date,
  });
  assert.equal(preview.survival.remaining, -1);
  assert.equal(preview.recovery, 11);
  const reset = buildSpendView(
    resetSpendWindow(data, { paydayKeep: 0, now: date }),
    date,
  );
  assert.equal(reset.survival.remaining, 64_000);
  assert.equal(
    recoverySnapshot(reset.pace, reset.leftover, reset.dailyLimit).recoveryDays,
    0,
  );
});

test("fractional daily plans do not add recovery days at funded boundaries", () => {
  const plan = 1_000_000 / 30;
  const buffer = cycleSpendBuffer(
    plan,
    100_000,
    900_000,
    new Date("2026-11-01T12:00:00"),
    new Date("2026-11-30T12:00:00"),
    new Date("2026-11-03T12:00:00"),
  );
  assert.equal(buffer.cashDeficit, 0);
  assert.equal(cashRecoveryDeficit(900_000, plan, 28), 0);
  assert.equal(
    recoverySnapshot(buildSpendView(fixture(), now).pace, buffer, plan)
      .recoveryDays,
    0,
  );
  // 30k / 7 cannot be represented exactly; three allowances are still three days.
  assert.equal(recoveryDays((30_000 / 7) * 4, 1, 30_000 / 7), 3);
});
