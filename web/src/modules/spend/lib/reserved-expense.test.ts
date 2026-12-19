import assert from "node:assert/strict";
import { test } from "node:test";
import { recordPayment } from "@/modules/subscriptions/lib/calc";
import { createDefaultSubscriptionsData, type Bill } from "@/modules/subscriptions/lib/types";
import { createDefaultAppData, type Expense } from "../types";
import { buildMobileSnapshot, buildRealtimePayload, buildSpendView } from "./mobile-snapshot";
import { survivalSnapshot } from "./revenue";
import { applyEssentialCharge, releaseEssentialCharge } from "./reserved-expense";
import { dailyAverage, recoverySnapshot, totalOnDate } from "./stats";

function spend(partial: Partial<Expense>): Expense {
  return {
    id: partial.id ?? "e1",
    amount: partial.amount ?? 150000,
    category: partial.category ?? "other",
    note: partial.note ?? "ELECTRICITY",
    date: partial.date ?? "2026-09-19",
    createdAt: partial.createdAt ?? "2026-09-19T00:00:00.000Z",
    smsKey: "sms:power",
    ...partial,
  };
}

test("an essential charge is drawn out of the limit and a created row can be undone", () => {
  const data = { ...createDefaultAppData(), expenses: [spend({})] };
  const charged = applyEssentialCharge(data, {
    billId: "power",
    occurrenceId: JSON.stringify(["power", "2026-09-20"]),
    name: "Electricity",
    amount: 150000,
    date: "2026-09-19",
  });
  assert.equal(charged.expenses[0]?.kind, "reserved");
  assert.equal(totalOnDate(charged.expenses, new Date("2026-09-19T12:00:00Z")), 0);
  const held = survivalSnapshot(charged.revenue, charged.expenses, new Date("2026-09-19T12:00:00Z"), {
    billReserve: 0,
  });
  const withHold = survivalSnapshot(
    { ...createDefaultAppData().revenue, entries: [{ id: "r", amount: 500000, receivedOn: "2026-09-01", createdAt: "2026-09-01T00:00:00.000Z" }], endDate: "2026-09-30", spendFrom: "2026-09-01" },
    [],
    new Date("2026-09-19T12:00:00Z"),
    { billReserve: 150000 },
  );
  assert.equal(withHold.spendable, 350000);
  assert.ok(held.remaining <= held.spendable);
  const undone = releaseEssentialCharge(charged, JSON.stringify(["power", "2026-09-20"]));
  assert.equal(undone.expenses[0]?.kind, "spend");
  assert.equal(totalOnDate(undone.expenses, new Date("2026-09-19T12:00:00Z")), 150000);
});

test("a charge recorded in the app is removed on undo", () => {
  const created = applyEssentialCharge(createDefaultAppData(), {
    billId: "net",
    occurrenceId: "occ",
    name: "Internet",
    amount: 80000,
    date: "2026-09-19",
  });
  assert.equal(created.expenses.length, 1);
  assert.equal(created.expenses[0]?.smsKey, undefined);
  assert.equal(releaseEssentialCharge(created, "occ").expenses.length, 0);
});

const now = new Date("2026-09-19T12:00:00");
const bill: Bill = {
  id: "power", name: "Electricity", amount: 150000, nextDue: "2026-09-20",
  anchorDay: 20, frequency: "monthly", category: "Utilities", essential: true,
  paused: false, autopay: false, notes: "",
};
function averageFixture() {
  const data = createDefaultAppData();
  data.revenue = {
    payday: 22, setupMode: "balance", spendFrom: "2026-09-01", endDate: "2026-09-30",
    entries: [{ id: "cycle", amount: 1000000, receivedOn: "2026-09-01", createdAt: "2026-09-01T00:00:00Z" }],
  };
  data.expenses = [spend({ id: "food", amount: 400000, category: "food", note: "Food", date: "2026-09-01", smsKey: undefined })];
  return data;
}
function charge(data = averageFixture()) {
  return applyEssentialCharge(data, {
    billId: bill.id, occurrenceId: JSON.stringify([bill.id, bill.nextDue]),
    name: bill.name, amount: bill.amount, date: "2026-09-19",
  });
}

test("paying an essential bill preserves cycle and 30-day averages across web, mobile and realtime", () => {
  const data = averageFixture();
  const subscriptions = { ...createDefaultSubscriptionsData(), bills: [bill] };
  const before = buildSpendView(data, now, subscriptions);
  const charged = charge(data);
  const paid = recordPayment(subscriptions, bill.id, bill.amount, "2026-09-19", bill.nextDue);
  const snapshot = buildMobileSnapshot({ spend: charged, now, subscriptions: paid });
  const after = snapshot.spend;
  const realtime = buildRealtimePayload(snapshot);
  assert.equal(after.survival.spentThisCycle, before.survival.spentThisCycle);
  assert.equal(after.leftover?.spent, 400000);
  assert.equal(after.leftover?.daysElapsed, before.leftover?.daysElapsed);
  assert.equal(after.pace.average, before.pace.average);
  assert.equal(after.dailyAverage30, before.dailyAverage30);
  assert.deepEqual(realtime.spend.leftover, after.leftover);
  assert.deepEqual(realtime.spend.pace, after.pace);
  assert.equal(after.survival.remaining, before.survival.remaining);
  assert.equal(before.survival.usage?.bills, 0);
  assert.equal(after.survival.usage?.bills, 150000);
  assert.equal(after.survival.usage?.spent, 400000);
  assert.equal(after.survival.usage?.used, 550000);
  assert.equal(after.billAdvice?.reservedFund.drawn, bill.amount);
  assert.equal(after.billAdvice?.reservedFund.required, 0);
  assert.equal(after.expenses.length, 2);
  assert.equal(after.transactions.find((row) => row.billId === bill.id)?.amount, bill.amount);
});

test("calendar and active-day averages exclude essential charges, including bill-only days", () => {
  const data = averageFixture();
  const charged = charge(data);
  assert.equal(dailyAverage(charged.expenses, { lastDays: 30 }, now), 400000 / 30);
  assert.equal(dailyAverage(charged.expenses, { lastDays: 30, onlyDaysWithSpend: true }, now), 400000);
  assert.equal(dailyAverage(charged.expenses.filter((row) => row.kind === "reserved"), undefined, now), 0);
  const undone = releaseEssentialCharge(charged, JSON.stringify([bill.id, bill.nextDue]));
  assert.equal(dailyAverage(undone.expenses, undefined, now), dailyAverage(data.expenses, undefined, now));
});

test("essential bills do not raise the average or recovery under a default daily budget", () => {
  const data = averageFixture();
  data.revenue = { payday: 22, setupMode: "daily_default", entries: [] };
  data.budget.dailyLimit = 25000;
  const before = buildSpendView(data, now);
  const charged = charge(data);
  const after = buildSpendView(charged, now);
  assert.deepEqual(after.leftover, before.leftover);
  assert.equal(after.dailyAverage30, before.dailyAverage30);
  const pace = { ...after.pace, start: now, end: now };
  const window = recoverySnapshot(pace, after.leftover, after.dailyLimit);
  assert.equal(window.average, 400000 / 19);
  assert.equal(window.recoveryDays, 0);
});
