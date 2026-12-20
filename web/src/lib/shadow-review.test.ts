import emptySpend from "../../../security-v2/empty-spend.json";
import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppData } from "../modules/spend/types";
import { reviewPilotWorkspace } from "./shadow-review";

const now = new Date("2026-01-05T03:00:00.000Z");
const debit = {
  message: "000*****00 has been debited with 7,890.25. Date: 2026-01-01. Remarks: FICTIONAL CAFE Balance: 987,654.32,",
  date: "2026-01-01", timestamp: "2026-01-01T04:00:00Z", credited: false, amountMinor: 789025, balanceMinor: 98765432,
};
const credit = {
  message: "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26.",
  date: "2026-01-02", timestamp: "2026-01-02T04:00:00Z", credited: true, amountMinor: 123401, balanceMinor: 321504,
};

test("unlocked review reproduces Android minor units, rejects altered observations, and handles late SMS", () => {
  const rows: [string, string][] = [["spend/data.json", JSON.stringify({ data: createDefaultAppData() })]];
  const replay = (...receipts: unknown[]) => reviewPilotWorkspace(rows, now, receipts)!;
  const first = replay(debit, credit);
  assert.match(first.summary, /Банкны үлдэгдэл \(2026-01-02\)/u);
  assert.equal(first.evidence, replay(debit, credit, debit).evidence);
  const reread = { ...credit, timestamp: "2026-01-02T04:00:04Z", viaBalanceRefresh: true };
  assert.equal(first.evidence, replay(debit, credit, reread).evidence);
  assert.equal(JSON.parse(replay(reread, credit).evidence)[0].length, 1);
  assert.throws(() => replay({ ...credit, viaBalanceRefresh: "yes" }), /invalid_shadow/);
  const [ledger] = JSON.parse(replay(credit, debit).evidence);
  assert.deepEqual(ledger.map((entry: unknown[]) => entry.slice(3)), [[123401, 321504], [789025, 98765432]]);
  assert.throws(() => replay({ ...debit, balanceMinor: 0 }), /invalid_shadow/);
  assert.throws(() => replay({ ...debit, credited: true }), /invalid_shadow/);
  assert.throws(() => replay({ ...credit, date: "2026-01-03" }), /invalid_shadow/);
});

test("local command previews reuse the existing rules and leave the source and report unchanged", () => {
  const rows: [string, string][] = [["spend/data.json", JSON.stringify(createDefaultAppData())]];
  const run = (command = "") => reviewPilotWorkspace(rows, now, [], command)!;
  const initial = run();
  assert.match(run("99").summary, /00 expense/);
  assert.match(run("expense 42.02 food").summary, /42.02/);
  assert.match(run("disable expense").summary, /унтраалттай/);
  assert.match(run("11").summary, /асаалттай/);
  for (const invalid of ["00 -1 food", "00 1.234 food", "bill unknown", "01 100", "11 xyz", "02 200"]) {
    assert.throws(() => run(invalid), /invalid_command/);
  }
  assert.equal(initial.evidence, run().evidence);
  assert.equal(reviewPilotWorkspace([], now, []), null);
});

type Rows = [string, string | null][];
function write(rows: Rows, command: string, receipts: unknown[] = []) {
  const value = reviewPilotWorkspace(rows, now, receipts, command, { inbox: receipts.map((_, n) => String(n).repeat(64)) });
  assert.ok(value && "rows" in value && Array.isArray(value.rows));
  return value.rows as Rows;
}
const read = (rows: Rows, path: string) => JSON.parse(new Map(rows).get(path)!);

test("private edits preserve original rows and calculate balances, summaries and payments only on the client", () => {
  const spend = createDefaultAppData();
  const original = { id: "old", category: "food", note: "existing", amount: 1.25, date: "2026-01-01",
    createdAt: now.toISOString(), extension: { precise: "1234567890123456789" } };
  const rows: Rows = [
    ["spend/data.json", JSON.stringify({ tag: 12, data: { ...spend, expenses: [original], unknown: [1, 2] } })],
    ["notes/data.json", '{"unknown": 1234567890123456789123456789}'],
    ["spend/summary.json", null],
  ];
  const updated = write(rows, "expense 42.02 food private purchase", [debit, credit]);
  const data = read(updated, "spend/data.json");
  assert.equal(data.tag, 12);
  assert.deepEqual(data.data.unknown, [1, 2]);
  assert.deepEqual(data.data.expenses.find((e: { id: string }) => e.id === "old"), original);
  assert.equal(data.data.expenses[0].note, "private purchase");
  assert.equal(data.data.bankTransactions.length, 2);
  assert.equal(data.data.dailyBalances[0].id, "2026-01-04");
  assert.equal(data.data.dailyBalances[0].balance, 3215.04);
  assert.deepEqual(data.data.dailyBalances.map((row: {id: string}) => row.id),
    ["2026-01-04", "2026-01-03", "2026-01-02", "2026-01-01"]);
  assert.equal(read(rows, "spend/data.json").data.expenses.length, 1);
  assert.equal(updated[1][1], rows[1][1]);
  const summary = read(updated, "spend/summary.json");
  assert.equal(summary.vaultManual.period.kind, "manual");
  assert.equal(summary.vaultManual.totals.bankOutflows, 789025);
  assert.equal(summary.vaultWeekly.totals.bankInflows, 123401);
  assert.equal(summary.vaultWeekly.totals.bankOutflows, 789025);
  assert.equal(summary.vaultInbox.length, 2);
  const again = write(updated, "", [debit, credit]);
  const unlocked = reviewPilotWorkspace(again, now, [])!;
  assert.match(unlocked.summary, /Сүүлд бүртгэсэн зарлага .*42[.,]02/u);
  assert.ok(!unlocked.summary.includes("private purchase"));
  assert.equal(read(again, "spend/data.json").data.bankTransactions.length, 2);
  assert.deepEqual(read(again, "spend/summary.json").data.summary, summary.data.summary);
  const disabled = write(again, "12");
  assert.throws(() => write(disabled, "00 12 food"), /invalid_command/);
  assert.equal(read(write(disabled, "11"), "spend/data.json").data.settings.trackingEnabled, true);
  assert.throws(() => write([["spend/data.json", rows[0][1]!.replace('"tag":12', '"tag":9007199254740993')]], "12"), /invalid_shadow/);
  assert.throws(() => write([rows[0], ["spend/summary.json", '{"opaque":9007199254740993}']], ""), /invalid_shadow/);
});

test("private bill matching includes archives, updates both documents and refuses a second payment", () => {
  const spend = createDefaultAppData();
  const expense = { id: "fee", category: "other", amount: 50, note: "fee", date: "2026-01-04",
    createdAt: "2026-01-04T00:00:00Z", unknown: true };
  const archive = { ...spend, id: "past", archivedAt: now.toISOString(), expenses: [expense] };
  const bill = { id: "plan", name: "Plan", amount: 50, category: "Utilities", currency: "MNT",
    frequency: "monthly", nextDue: "2026-01-05", anchorDay: 5, paused: false, autopay: false, notes: "" };
  const rows: Rows = [
    ["spend/data.json", JSON.stringify({ ...spend, archives: [archive] })],
    ["subscriptions/data.json", JSON.stringify({ data: { version: 1, updatedAt: now.toISOString(), bills: [bill], payments: [] } })],
    ["spend/summary.json", null],
  ];
  const result = write(rows, "08 Plan");
  const saved = read(result, "spend/data.json").archives[0].expenses[0];
  assert.equal(saved.billId, "plan");
  assert.equal(saved.unknown, true);
  assert.equal(read(result, "subscriptions/data.json").data.payments.length, 1);
  assert.throws(() => write(result, "08 Plan"), /invalid_command/);
});

test("meter preview saves the chosen series only and help never stages an edit", () => {
  const meter = { version: 1, updatedAt: now.toISOString(), series: [{ id: "a",
    readings: [{ id: "r", date: "2026-01-01", kwh: 10 }] }] };
  const rows: Rows = [
    ["spend/data.json", JSON.stringify(createDefaultAppData())],
    ["electricity/data.json", JSON.stringify({ data: meter })],
    ["spend/summary.json", null],
  ];
  const changed = write(rows, "01 15.75");
  assert.equal(read(changed, "electricity/data.json").data.series[0].readings[1].kwh, 15.75);
  assert.equal(read(rows, "electricity/data.json").data.series[0].readings.length, 1);
  assert.ok(!("rows" in reviewPilotWorkspace(rows, now, [], "99", { inbox: [] })!));
});

test("the native and browser empty-ledger template matches Spend defaults", () => {
  const defaults = createDefaultAppData();
  defaults.updatedAt = defaults.budget.updatedAt = "";
  assert.deepEqual(emptySpend, defaults);
});

test("protected utility replies update only the matching unpaid month and never become bank transactions", () => {
  const bill = { id: "power", name: "Power", category: "Utilities", amount: 300, frequency: "monthly",
    currency: "MNT", nextDue: "2026-01-15", anchorDay: 15, electricityAccountCode: "000", notes: "", paused: false };
  const utility = { kind: "electricity", sender: "137004", message: "KOD: 000,uldegdel: 12,345.67MNT baina.",
    timestamp: "2026-01-03T04:00:00Z" };
  const rows: Rows = [["spend/data.json", JSON.stringify(createDefaultAppData())],
    ["spend/summary.json", null], ["subscriptions/data.json", JSON.stringify({ data: { version: 1,
      updatedAt: now.toISOString(), bills: [bill], payments: [] } })]];
  const next = write(rows, "", [debit, utility, utility]);
  assert.equal(read(next, "subscriptions/data.json").data.bills[0].amount, 12345.67);
  assert.equal(read(next, "subscriptions/data.json").data.payments.length, 0);
  assert.equal(read(next, "spend/data.json").bankTransactions.length, 1);
  assert.throws(() => write(rows, "", [{ ...utility, sender: "other" }]), /invalid_shadow/);
  assert.throws(() => write(rows, "", [{ ...utility, message: "KOD: 000,invalid" }]), /invalid_shadow/);
  assert.match(reviewPilotWorkspace(rows.slice(0, 2), now, [utility, credit])!.summary, /холбоогүй/);
});
