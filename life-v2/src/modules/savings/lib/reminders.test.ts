import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultAppData } from "@/modules/spend/types";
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

test("new month reminder remains due throughout month and across missed months", () => {
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-09-01")).filter(
      (r) => r.kind === "interest",
    ).length,
    1,
  );
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-09-30")).filter(
      (r) => r.kind === "interest",
    ).length,
    1,
  );
  assert.deepEqual(
    pendingSavingsReminders(data, settings, now("2026-11-12"))
      .filter((r) => r.kind === "interest")
      .map((r) => r.dueDate),
    ["2026-09-01", "2026-10-01", "2026-11-01"],
  );
});
test("payday fires on the due day and keeps prior unpaid periods", () => {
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
    1,
  );
  assert.equal(
    pendingSavingsReminders(data, settings, now("2026-10-23")).filter(
      (r) => r.kind === "transfer",
    ).length,
    2,
  );
});
test("payday 31 is clamped in February including leap years", () => {
  const d = { ...data, revenue: { ...data.revenue, payday: 31 } };
  for (const [year, day] of [
    [2027, 28],
    [2028, 29],
  ]) {
    const result = pendingSavingsReminders(
      d,
      { ...settings, reminderStartMonth: `${year}-02` },
      now(`${year}-02-${day}`),
    );
    assert.equal(
      result.find((r) => r.kind === "transfer")?.dueDate,
      `${year}-02-${day}`,
    );
  }
});
test("new cycle triggers early; recording a balance after payday shares one receipt", () => {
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
  assert.equal(early[0].suggestedAmount, 162000);
  const paidEarly = recordSavingsReminder(
    settings,
    early[0],
    162000,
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
    pendingSavingsReminders(data, reloaded, now("2026-10-01")).filter(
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
