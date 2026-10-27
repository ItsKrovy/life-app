import assert from "node:assert/strict";
import test from "node:test";
import { parseISO } from "date-fns";
import { createDefaultAppData } from "../types";
import { buildBalanceCalendar } from "./balance-calendar";
import { recordDailyBankBalance } from "./bank-ledger";
import { applySms } from "./sms";

const now = parseISO("2026-10-27T12:00:00");
function history() {
  let data = createDefaultAppData();
  for (const [date, direction, amount, balance] of [
    ["2026-09-30", "credited", 100.10, 1000.57],
    ["2026-10-02", "debited", 0.10, 1000.47],
    ["2026-10-02", "debited", 0.20, 1000.27],
    ["2026-10-02", "credited", 50.25, 1050.52],
    ["2026-10-28", "debited", 1050.52, 0],
  ] as const) {
    data = applySms(data,
      `110*****02 has been ${direction} with ${amount.toFixed(2)}. Date: ${date}. Remarks: TEST Balance: ${balance.toFixed(2)},`,
      parseISO(`${date}T12:00:00`)).data;
  }
  return recordDailyBankBalance(data, "2026-10-03", now);
}

test("calendar carries bank balances across months and quiet days with the original observation date", () => {
  const data = history();
  const before = JSON.stringify(data);
  const days = buildBalanceCalendar(data, parseISO("2026-10-15"), now);
  assert.equal(days.length, 31);
  assert.equal(days[0]!.snapshot?.balance, 1000.57);
  assert.equal(days[0]!.snapshot?.observedOn, "2026-09-30");
  assert.equal(days[0]!.carried, true);
  assert.equal(days[1]!.snapshot?.balance, 1050.52);
  assert.equal(days[1]!.carried, false);
  assert.equal(days[2]!.snapshot?.observedOn, "2026-10-02");
  assert.equal(days[2]!.carried, true);
  assert.equal(days[26]!.snapshot?.balance, 1050.52);
  assert.equal(JSON.stringify(data), before);
});

test("calendar totals count bank receipts once, keep cents, and omit future observations", () => {
  const data = history();
  data.expenses.push({ id: "manual", amount: 999, category: "other", note: "Not a bank receipt",
    date: "2026-10-02", createdAt: now.toISOString() });
  const days = buildBalanceCalendar(data, parseISO("2026-10-01"), now);
  assert.equal(days[1]!.outgoing, 0.30);
  assert.equal(days[1]!.income, 50.25);
  assert.equal(days[1]!.transactions, 3);
  assert.equal(days[26]!.future, false);
  assert.equal(days[27]!.future, true);
  assert.equal(days[27]!.snapshot, null);
  assert.equal(days[27]!.outgoing, 0);
  assert.equal(days[27]!.transactions, 0);
  const tomorrow = buildBalanceCalendar(data, parseISO("2026-10-01"), parseISO("2026-10-28"))[27]!;
  assert.equal(tomorrow.snapshot?.balance, 0);
  assert.equal(tomorrow.carried, false);
});

test("calendar never invents bank history from a planning balance or later receipts", () => {
  const data = history();
  data.revenue.entries = [{ id: "estimate", amount: 999999, receivedOn: "2026-09-01", createdAt: now.toISOString() }];
  const days = buildBalanceCalendar(data, parseISO("2026-09-01"), now);
  assert.ok(days.slice(0, 29).every((day) => day.snapshot === null));
  assert.equal(days[29]!.snapshot?.balance, 1000.57);
  const empty = buildBalanceCalendar(createDefaultAppData(), parseISO("2024-02-01"), now);
  assert.equal(empty.length, 29);
  assert.equal(empty[28]!.date, "2024-02-29");
  assert.ok(empty.every((day) => day.snapshot === null));
});
