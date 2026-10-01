import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultSettings, type PlannerSettings } from "./defaults";
import { calculateMonthlyAccrual } from "./interest-accrual";

function settings(overrides: Partial<PlannerSettings> = {}): PlannerSettings {
  return {
    ...createDefaultSettings(),
    interestAccrualRules: { ...createDefaultSettings().interestAccrualRules, includeToday: true },
    annualRate: 12,
    taxRate: 10,
    accrualOpeningBalance: { amount: 1_632_000, effectiveDate: "2026-09-01" },
    ...overrides,
  };
}

test("a day-14 deposit changes only day 14 onward", () => {
  const result = calculateMonthlyAccrual(
    settings({
      depositHistory: [{ id: "deposit", amount: 200_000, date: "2026-09-14" }],
    }),
    "2026-09",
    "2026-09-30",
  );
  assert.equal(result.daily[12]?.balance, 1_632_000);
  assert.equal(result.daily[13]?.balance, 1_832_000);
  assert.equal(result.grossAccrued, 17_214.25);
  assert.equal(result.estimatedTax, 1_721.43);
  assert.equal(result.netAccrued, 15_492.82);
});

test("multiple deposits, withdrawals, first/last-day changes and backdated edits reconstruct daily balances", () => {
  const result = calculateMonthlyAccrual(
    settings({
      depositHistory: [
        { id: "first", amount: 100, date: "2026-09-01" },
        { id: "withdraw", amount: -50, date: "2026-09-15" },
        { id: "last", amount: 25, date: "2026-09-30" },
      ],
    }),
    "2026-09",
    "2026-09-30",
  );
  assert.equal(result.daily[0]?.balance, 1_632_100);
  assert.equal(result.daily[14]?.balance, 1_632_050);
  assert.equal(result.daily[29]?.balance, 1_632_075);
});

test("gross and net baselines replace covered dates and zero survives", () => {
  const gross = calculateMonthlyAccrual(
    settings({
      interestBaselines: [{
        month: "2026-09",
        amount: 5_000,
        kind: "gross",
        accruedThrough: "2026-09-13",
        updatedAt: "2026-09-13T12:00:00Z",
      }],
    }),
    "2026-09",
    "2026-09-14",
  );
  assert.equal(gross.daysCalculated, 1);
  assert.equal(gross.grossAccrued, 5_536.55);
  assert.equal(gross.netAccrued, 4_982.89);

  const net = calculateMonthlyAccrual(
    settings({
      interestBaselines: [{
        month: "2026-09",
        amount: 0,
        kind: "net",
        accruedThrough: "2026-09-13",
        updatedAt: "2026-09-13T12:00:00Z",
      }],
    }),
    "2026-09",
    "2026-09-14",
  );
  assert.equal(net.daysCalculated, 1);
  assert.equal(net.netAccrued, 482.89);
});

test("rate changes and a 366-day convention apply by effective date", () => {
  const result = calculateMonthlyAccrual(
    settings({
      annualRate: 10,
      accrualOpeningBalance: { amount: 3_660, effectiveDate: "2024-02-01" },
      interestRateHistory: [{ effectiveDate: "2024-02-29", annualRate: 20 }],
      interestAccrualRules: {
        ...createDefaultSettings().interestAccrualRules,
        dayCountBasis: 366,
        includeToday: true,
      },
    }),
    "2024-02",
    "2024-02-29",
  );
  assert.equal(result.daysCalculated, 29);
  assert.equal(result.daily[27]?.grossInterest, 1);
  assert.equal(result.daily[28]?.grossInterest, 2);
  assert.equal(result.grossAccrued, 30);
});

test("incomplete history is explicit and credited interest stays separately identifiable", () => {
  const unknown = calculateMonthlyAccrual(
    settings({ accrualOpeningBalance: undefined }),
    "2026-09",
    "2026-09-14",
  );
  assert.equal(unknown.complete, false);
  assert.equal(unknown.grossAccrued, null);
  assert.match(unknown.unknownReason ?? "", /opening balance/i);

  const credited = calculateMonthlyAccrual(
    settings({
      depositHistory: [{
        id: "credit",
        amount: 1_000,
        date: "2026-10-03",
        reminderKind: "interest",
        sourceId: "reminder:interest:2026-09",
        earningMonth: "2026-09",
      }],
    }),
    "2026-09",
    "2026-09-30",
  );
  assert.equal(credited.creditedNet, 1_000);
  assert.equal(credited.creditedDate, "2026-10-03");
});

test("completed-day accrual resets on the first and includes the final day in last month's review", () => {
  const state = settings({ interestAccrualRules: createDefaultSettings().interestAccrualRules });
  const first = calculateMonthlyAccrual(state, "2026-10", "2026-10-01");
  assert.equal(first.grossAccrued, 0);
  assert.equal(first.netAccrued, 0);
  assert.equal(first.daysCalculated, 0);
  const closed = calculateMonthlyAccrual(state, "2026-09", "2026-10-01");
  assert.equal(closed.daysCalculated, 30);
  assert.equal(closed.grossAccrued, 16096.5);
  assert.equal(closed.netAccrued, 14486.85);
  const second = calculateMonthlyAccrual(state, "2026-10", "2026-10-02");
  assert.equal(second.daysCalculated, 1);
  assert.equal(second.grossAccrued, 536.55);
});
