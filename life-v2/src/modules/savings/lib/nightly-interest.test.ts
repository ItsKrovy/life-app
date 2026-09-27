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

test("missing days are not silently filled with today's balance", () => {
  const result = accrueNightlyInterest(
    settings(),
    "2026-09-30",
    "2026-10-01T00:00:00.000Z",
  );
  assert.equal(result.status, "date-gap");
  assert.equal(result.settings.interestBaselines[0]?.amount, 5_000);
});

test("morning cron processes the previous bank day", () => {
  assert.equal(completedBankDate("2026-10-01"), "2026-09-30");
});

test("00:05 UTC runs inside the same date’s Ulaanbaatar morning window", () => {
  const instant = new Date("2026-09-27T00:05:00.000Z");
  const ulaanbaatarDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant);
  assert.equal(DEFAULT_TIME_ZONE, "Asia/Ulaanbaatar");
  assert.equal(ulaanbaatarDate, "2026-09-27");
  assert.equal(isCronWindow(instant, DEFAULT_TIME_ZONE), true);
  assert.equal(completedBankDate(ulaanbaatarDate), "2026-09-26");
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
