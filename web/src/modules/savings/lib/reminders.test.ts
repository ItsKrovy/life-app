import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultSettings, normalizePlannerSettings } from "./defaults";
import {
  pendingSavingsReminders,
  recordSavingsReminder,
  type SavingsReminder,
} from "./reminders";
import { mergePlannerSettings } from "./merge";

const now = (date: string) => new Date(`${date}T12:00:00`);
const settings = { ...createDefaultSettings(), reminderStartMonth: "2026-09" };
const interest: SavingsReminder = {
  id: "reminder:interest:2026-09",
  kind: "interest",
  dueDate: "2026-09-01",
  label: "September 2026",
  suggestedAmount: 0,
};

test("previous-month review appears on the 1st and remains pending across missed months", () => {
  assert.equal(
    pendingSavingsReminders(settings, now("2026-09-01")).filter(
      (r) => r.kind === "interest",
    ).length,
    0,
  );
  assert.equal(
    pendingSavingsReminders(settings, now("2026-09-30")).filter(
      (r) => r.kind === "interest",
    ).length,
    0,
  );
  assert.deepEqual(
    pendingSavingsReminders(settings, now("2026-10-01"))
      .filter((r) => r.kind === "interest")
      .map((r) => [r.earningMonth, r.dueDate]),
    [["2026-09", "2026-10-01"]],
  );
  assert.deepEqual(
    pendingSavingsReminders(settings, now("2026-11-12"))
      .filter((r) => r.kind === "interest")
      .map((r) => r.dueDate),
    ["2026-10-01", "2026-11-01"],
  );
});
test("only monthly interest reminders appear across payday boundaries", () => {
  for (const date of ["2026-09-21", "2026-09-22", "2026-10-23"])
    assert.ok(pendingSavingsReminders(settings, now(date)).every(r => r.kind === "interest"));
});
test("interest completion updates real balance and earned interest exactly once, survives reload", () => {
  const saved = recordSavingsReminder(settings, interest, 15000, "2026-09-20");
  assert.equal(saved.balance, settings.balance + 15000);
  assert.equal(saved.totalInterestEarned, 15000);
  assert.equal(
    recordSavingsReminder(saved, interest, 15000, "2026-09-20"),
    saved,
  );
  const reloaded = normalizePlannerSettings(JSON.parse(JSON.stringify(saved)));
  assert.equal(
    pendingSavingsReminders(reloaded, now("2026-11-01")).filter(
      (r) => r.kind === "interest",
    ).length,
    1,
  );
  assert.equal(reloaded.reminderStartMonth, "2026-09");
});
test("retired transfer reminders cannot create deposits; interest validates amounts", () => {
  const transfer = { ...interest, id: "reminder:transfer:2026-09-22", kind: "transfer" } as unknown as SavingsReminder;
  assert.throws(() => recordSavingsReminder(settings, transfer, 163000, "2026-09-22"), /no longer available/);
  assert.equal(recordSavingsReminder(settings, interest, 0, "2026-09-22").depositHistory.length, 1);
  for (const amount of [NaN, Infinity, -1])
    assert.throws(() => recordSavingsReminder(settings, interest, amount, "2026-09-22"));
});
test("two devices completing the same period do not double count money during sync", () => {
  const local = recordSavingsReminder(settings, interest, 15000, "2026-09-20");
  const remote = recordSavingsReminder(settings, interest, 16000, "2026-09-21");
  const merged = mergePlannerSettings({
    base: settings,
    local,
    remote,
    localUpdatedAt: "2026-09-20T00:00:00Z",
    remoteUpdatedAt: "2026-09-21T00:00:00Z",
  });
  assert.equal(merged.depositHistory.length, 1);
  assert.equal(merged.balance, settings.balance + 16000);
  assert.equal(merged.totalInterestEarned, 16000);
});
test("different offline periods and ordinary deposits merge without losing contributions", () => {
  const local = recordSavingsReminder(settings, interest, 15000, "2026-09-20");
  const remote = recordSavingsReminder(
    settings,
    { ...interest, id: "reminder:interest:2026-10" },
    17000,
    "2026-10-01",
  );
  remote.balance += 5000;
  remote.depositHistory.push({
    id: "manual",
    amount: 5000,
    date: "2026-10-01",
  });
  const merged = mergePlannerSettings({
    base: settings,
    local,
    remote,
    localUpdatedAt: null,
    remoteUpdatedAt: null,
  });
  assert.equal(merged.balance, settings.balance + 37000);
  assert.equal(merged.totalInterestEarned, 32000);
  assert.equal(merged.depositHistory.length, 3);
});

test("monthly review includes the last night and suggests the credit after ten percent tax", () => {
  const reminders = pendingSavingsReminders({
    ...settings,
    annualRate: 12,
    taxRate: 10,
    accrualOpeningBalance: { amount: 1_632_000, effectiveDate: "2026-09-01" },
    interestBaselines: [{ month: "2026-09", amount: 15_559.95, kind: "gross", accruedThrough: "2026-09-29", updatedAt: "2026-09-30T00:00:00Z" }],
  }, now("2026-10-01"));
  const review = reminders.find((row) => row.kind === "interest")!;
  assert.equal(review.estimatedGross, 16_096.5);
  assert.equal(review.suggestedAmount, 14_486.85);
  const saved = recordSavingsReminder(settings, review, review.suggestedAmount, "2026-10-01");
  assert.equal(saved.balance, settings.balance + 14_486.85);
});
