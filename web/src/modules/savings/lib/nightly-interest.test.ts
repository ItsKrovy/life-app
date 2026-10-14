import assert from "node:assert/strict";
import { test } from "node:test";
import { isCronWindow } from "@/lib/cron";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { createDefaultSettings, type PlannerSettings } from "./defaults";
import { accrueNightlyInterest, completedBankDate } from "./nightly-interest";

function settings(overrides: Partial<PlannerSettings> = {}): PlannerSettings {
  return {
    ...createDefaultSettings(),
    balance: 1_632_000,
    annualRate: 12,
    taxRate: 10,
    interestBaselines: [{
      month: "2026-09",
      amount: 5_000,
      kind: "gross",
      accruedThrough: "2026-09-27",
      updatedAt: "2026-09-27T12:00:00.000Z",
    }],
    ...overrides,
  };
}

test("daily accrual adds one daily amount and retry is idempotent", () => {
  const first = accrueNightlyInterest(
    settings(),
    "2026-09-28",
    "2026-09-29T00:00:00.000Z",
  );
  assert.equal(first.status, "accrued");
  assert.equal(first.amountAdded, 536.55);
  assert.equal(first.accumulatedAmount, 5_536.55);

  const retry = accrueNightlyInterest(
    first.settings,
    "2026-09-28",
    "2026-09-29T00:05:00.000Z",
  );
  assert.equal(retry.status, "already-accrued");
  assert.equal(retry.amountAdded, 0);
  assert.equal(retry.settings.interestBaselines[0]?.amount, 5_536.55);
});

test("month rollover starts a fresh accumulator and preserves prior month", () => {
  const result = accrueNightlyInterest(
    settings({
      interestBaselines: [{
        month: "2026-09",
        amount: 16_000,
        kind: "gross",
        accruedThrough: "2026-09-30",
        updatedAt: "2026-09-30T12:00:00.000Z",
      }],
    }),
    "2026-10-01",
    "2026-10-02T00:00:00.000Z",
  );
  assert.equal(result.status, "accrued");
  assert.equal(result.settings.interestBaselines.length, 2);
  assert.equal(result.settings.interestBaselines.find((row) => row.month === "2026-09")?.amount, 16_000);
  assert.equal(result.settings.interestBaselines.find((row) => row.month === "2026-10")?.amount, 536.55);
});

test("net accumulators receive the after-tax daily amount", () => {
  const result = accrueNightlyInterest(
    settings({
      interestBaselines: [{
        month: "2026-09",
        amount: 4_500,
        kind: "net",
        accruedThrough: "2026-09-27",
        updatedAt: "2026-09-27T12:00:00.000Z",
      }],
    }),
    "2026-09-28",
    "2026-09-29T00:00:00.000Z",
  );
  assert.equal(result.amountAdded, 482.89);
  assert.equal(result.accumulatedAmount, 4_982.89);
});

test("missed cron runs catch up automatically and retries do not duplicate interest", () => {
  const result = accrueNightlyInterest(
    settings(),
    "2026-09-30",
    "2026-10-01T00:00:00.000Z",
  );
  assert.equal(result.status, "accrued");
  assert.equal(result.daysAccrued, 3);
  assert.equal(result.amountAdded, 1_609.65);
  assert.equal(result.settings.interestBaselines[0]?.amount, 6_609.65);
  assert.equal(result.settings.interestBaselines[0]?.accruedThrough, "2026-09-30");
  const retry = accrueNightlyInterest(result.settings, "2026-09-30", "2026-10-01T00:05:00.000Z");
  assert.equal(retry.status, "already-accrued");
  assert.equal(retry.amountAdded, 0);
});

test("catch-up uses historical balances and rates across month boundaries", () => {
  const state = settings({
    balance: 2_000,
    accrualOpeningBalance: { amount: 1_000, effectiveDate: "2026-09-28" },
    depositHistory: [{ id: "deposit", amount: 1_000, date: "2026-10-01" }],
    interestRateHistory: [
      { effectiveDate: "2026-09-28", annualRate: 36.5 },
      { effectiveDate: "2026-10-02", annualRate: 73 },
    ],
  });
  const result = accrueNightlyInterest(state, "2026-10-02", "2026-10-03T00:00:00.000Z");
  assert.equal(result.daysAccrued, 5);
  assert.equal(result.amountAdded, 9);
  assert.equal(result.settings.interestBaselines.find(row => row.month === "2026-09")?.amount, 5_003);
  assert.equal(result.accumulatedAmount, 6);
  let sequential = state;
  for (const date of ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"]) {
    sequential = accrueNightlyInterest(sequential, date, "2026-10-03T00:00:00.000Z").settings;
  }
  assert.deepEqual(result.settings, sequential);
});

test("older saves catch up using value dates, withdrawals, and net daily rounding", () => {
  const state = settings({
    balance: 1_500,
    annualRate: 36.5,
    interestBaselines: [{ month: "2026-09", amount: 100, kind: "net", accruedThrough: "2026-09-27", updatedAt: "2026-09-28T00:00:00Z" }],
    depositHistory: [
      { id: "deposit", amount: 1_000, date: "2026-09-28", valueDate: "2026-09-29" },
      { id: "withdrawal", amount: -500, date: "2026-09-30" },
      { id: "skipped", amount: 999, date: "2026-09-30", note: "Skipped · reminder" },
    ],
  });
  const result = accrueNightlyInterest(state, "2026-09-30", "2026-10-01T00:00:00Z");
  assert.equal(result.amountAdded, 4.05);
  assert.equal(result.accumulatedAmount, 104.05);
  const nextDayEligibility = accrueNightlyInterest({ ...state, interestAccrualRules: { ...state.interestAccrualRules, transactionEligibleSameDay: false } }, "2026-09-30", "2026-10-01T00:00:00Z");
  assert.equal(nextDayEligibility.amountAdded, 3.6);
});

test("morning cron processes the previous bank day", () => {
  assert.equal(completedBankDate("2026-10-01"), "2026-09-30");
});

test("delayed Vercel runs keep the Ulaanbaatar date and previous bank day", () => {
  for (const [at, expectedDate, bankDate] of [
    ["2026-09-27T00:05:00.000Z", "2026-09-27", "2026-09-26"],
    ["2026-10-01T00:59:59.999Z", "2026-10-01", "2026-09-30"],
    ["2027-01-01T00:59:59.999Z", "2027-01-01", "2026-12-31"],
  ]) {
    const instant = new Date(at);
    const ulaanbaatarDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant);
    assert.equal(DEFAULT_TIME_ZONE, "Asia/Ulaanbaatar");
    assert.equal(ulaanbaatarDate, expectedDate);
    assert.equal(isCronWindow(instant, DEFAULT_TIME_ZONE), true);
    assert.equal(completedBankDate(ulaanbaatarDate), bankDate);
  }
});


test("cutover from midnight to morning and retries never accrue a bank day twice", () => {
  const run = (state: PlannerSettings, at: string) => accrueNightlyInterest(
    state,
    completedBankDate(calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(at))),
    at,
  );
  const midnight = run(settings(), "2026-09-28T16:00:00.000Z");
  assert.equal(midnight.status, "accrued");
  const morning = run(midnight.settings, "2026-09-29T00:00:00.000Z");
  assert.equal(morning.status, "already-accrued");
  assert.equal(morning.amountAdded, 0);
  const retry = run(morning.settings, "2026-09-29T00:10:59.999Z");
  assert.equal(retry.status, "already-accrued");
  const next = run(retry.settings, "2026-09-30T00:00:00.000Z");
  assert.equal(next.status, "accrued");
  assert.equal(next.accrualDate, "2026-09-29");
});
