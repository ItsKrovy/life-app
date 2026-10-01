import assert from "node:assert/strict";
import { test } from "node:test";
import { createDefaultAppData, type Expense } from "../types";
import { survivalSnapshot } from "./revenue";
import { applyEssentialCharge, releaseEssentialCharge } from "./reserved-expense";
import { totalOnDate } from "./stats";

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
