import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultAppData } from "@/modules/spend/types";
import { applyNewBalance } from "@/modules/spend/lib/archive";
import { createDefaultSettings, normalizePlannerSettings } from "./defaults";
import {
  pendingSavingsReminders,
  recordSavingsReminder,
  type SavingsReminder,
} from "./reminders";
import { mergePlannerSettings } from "./merge";

const now = (date: string) => new Date(`${date}T12:00:00`);
const data = createDefaultAppData();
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
    pendingSavingsReminders(data, settings, now("2026-09-01")).filter(
      (r) => r.kind === "interest",
    ).length,
    0,
  );
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-09-30")).filter(
      (r) => r.kind === "interest",
    ).length,
    0,
  );
  assert.deepEqual(
    pendingSavingsReminders(data, settings, now("2026-10-01"))
      .filter((r) => r.kind === "interest")
      .map((r) => [r.earningMonth, r.dueDate]),
    [["2026-09", "2026-10-01"]],
  );
  assert.deepEqual(
    pendingSavingsReminders(data, settings, now("2026-11-12"))
      .filter((r) => r.kind === "interest")
      .map((r) => r.dueDate),
    ["2026-10-01", "2026-11-01"],
  );
});
test("configured payday does not trigger a transfer before a new cycle", () => {
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-09-21")).filter(
      (r) => r.kind === "transfer",
    ).length,
    0,
  );
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-09-22")).filter(
      (r) => r.kind === "transfer",
    ).length,
    0,
  );
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-10-23")).filter(
      (r) => r.kind === "transfer",
    ).length,
    0,
  );
});
test("new cycle triggers a transfer reminder and uses one receipt near payday", () => {
  const d = {
    ...data,
    selfTax: { accrued: 12000, rate: 10 },
    revenue: {
      ...data.revenue,
      entries: [
        {
          id: "cycle",
          amount: 1000000,
          receivedOn: "2026-09-20",
          createdAt: "2026-09-20T00:00:00Z",
        },
      ],
    },
  };
  const early = pendingSavingsReminders(d, settings, now("2026-09-20")).filter(
    (r) => r.kind === "transfer",
  );
  assert.equal(early.length, 1);
  assert.equal(early[0].suggestedAmount, 12000);
  const paidEarly = recordSavingsReminder(
    settings,
    early[0],
    12000,
    "2026-09-20",
  );
  assert.equal(
    pendingSavingsReminders(d, paidEarly, now("2026-09-22")).filter(
      (r) => r.kind === "transfer",
    ).length,
    0,
  );
  d.revenue.entries[0].receivedOn = "2026-09-23";
  assert.equal(
    pendingSavingsReminders(d, settings, now("2026-09-24")).filter(
      (r) => r.kind === "transfer",
    ).length,
    1,
  );
});
test("monthly transfer suggests only self-tax, regardless of percentage savings settings", () => {
  for (const saveThisMonth of [false, true]) {
    const d = {
      ...data,
      selfTax: { accrued: 278_000, rate: 15 },
      revenue: {
        ...data.revenue,
        saveThisMonth,
        savePercent: 10,
        entries: [{
          id: "cycle",
          amount: 2_826_090,
          receivedOn: "2026-10-23",
          createdAt: "2026-10-23T00:00:00Z",
        }],
      },
    };
    const reminders = pendingSavingsReminders(d, settings, now("2026-10-23"))
      .filter((r) => r.kind === "transfer");
    assert.equal(reminders.length, 1);
    assert.equal(reminders[0].suggestedAmount, 278_000);
    const saved = recordSavingsReminder(settings, reminders[0], 278_000, "2026-10-23");
    assert.equal(saved.balance, settings.balance + 278_000);
    assert.equal(saved.depositHistory[0].note, `Self-tax to savings · ${reminders[0].label}`);
    assert.equal(recordSavingsReminder(saved, reminders[0], 278_000, "2026-10-23"), saved);
    const reloaded = normalizePlannerSettings(JSON.parse(JSON.stringify(saved)));
    assert.equal(pendingSavingsReminders(d, reloaded, now("2026-10-23"))
      .filter((r) => r.kind === "transfer").length, 0);
  }
});
test("cycle-start self-tax remains the suggestion after the pot resets or new spending accrues", () => {
  const d = applyNewBalance({ ...data, selfTax: { accrued: 278_000, rate: 15 } }, {
    amount: 2_826_090,
    endDate: "2026-11-22",
    saveThisMonth: false,
    paySelfTax: true,
    now: now("2026-10-23"),
  });
  for (const accrued of [0, 15_000]) {
    d.selfTax.accrued = accrued;
    const reminders = pendingSavingsReminders(d, settings, now("2026-10-23"))
      .filter((r) => r.kind === "transfer");
    assert.equal(reminders.length, 1);
    assert.equal(reminders[0].suggestedAmount, 278_000);
  }
});
test("missed cycle reminders use archived self-tax without adding percentage savings", () => {
  const prior = applyNewBalance({ ...data, selfTax: { accrued: 278_000, rate: 15 } }, {
    amount: 2_826_090,
    endDate: "2026-09-22",
    saveThisMonth: true,
    now: now("2026-09-20"),
  });
  prior.selfTax.accrued = 15_000;
  const next = applyNewBalance(prior, {
    amount: 3_000_000,
    endDate: "2026-10-22",
    saveThisMonth: false,
    now: now("2026-10-20"),
  });
  next.selfTax.accrued = 15_000;
  const reminders = pendingSavingsReminders(next, settings, now("2026-10-23"))
    .filter((r) => r.kind === "transfer");
  assert.deepEqual(reminders.map((r) => r.suggestedAmount), [278_000, 15_000]);
});
test("cycles without self-tax do not request an extra savings transfer", () => {
  const d = applyNewBalance(data, {
    amount: 2_826_090,
    endDate: "2026-11-22",
    saveThisMonth: false,
    now: now("2026-10-23"),
  });
  for (const selfTaxDeducted of [undefined, 0]) {
    d.revenue.selfTaxDeducted = selfTaxDeducted;
    assert.equal(pendingSavingsReminders(d, settings, now("2026-10-23"))
      .filter((r) => r.kind === "transfer").length, 0);
  }
  d.selfTax.accrued = 15_000;
  assert.equal(pendingSavingsReminders(d, settings, now("2026-10-23"))
    .filter((r) => r.kind === "transfer").length, 0);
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
    pendingSavingsReminders(data, reloaded, now("2026-11-01")).filter(
      (r) => r.kind === "interest",
    ).length,
    1,
  );
  assert.equal(reloaded.reminderStartMonth, "2026-09");
});
test("actual transfer updates savings only, zero interest allowed, invalid amounts rejected", () => {
  const transfer = {
    ...interest,
    id: "reminder:transfer:2026-09-22",
    kind: "transfer" as const,
  };
  const saved = recordSavingsReminder(settings, transfer, 163000, "2026-09-22");
  assert.equal(saved.balance, settings.balance + 163000);
  assert.equal(saved.totalInterestEarned, settings.totalInterestEarned);
  assert.equal(
    recordSavingsReminder(settings, interest, 0, "2026-09-22").depositHistory
      .length,
    1,
  );
  for (const amount of [NaN, Infinity, -1])
    assert.throws(() =>
      recordSavingsReminder(settings, interest, amount, "2026-09-22"),
    );
  assert.throws(() =>
    recordSavingsReminder(settings, transfer, 0, "2026-09-22"),
  );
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
  const reminders = pendingSavingsReminders(data, {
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
