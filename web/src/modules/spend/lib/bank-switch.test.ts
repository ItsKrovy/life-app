import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppData, type AppData } from "../types";
import { applyNewBalance } from "./archive";
import { normalizeAppData } from "./appData";
import { bankBalanceOn, recordDailyBankBalance } from "./bank-ledger";
import { type BankSwitchCommand, protectBankSwitch } from "./bank-switch";
import { transitionBankSwitch, switchPayload } from "./bank-switch.server";
import { buildMobileSnapshot, buildRealtimePayload } from "./mobile-snapshot";
import { latestRevenue, survivalSnapshot } from "./revenue";
import { applySms } from "./sms";
import { mergeAppData } from "./merge";

const instant = new Date("2026-11-24T03:00:00Z");
const after = new Date("2026-11-24T04:00:00Z");
const id = () => crypto.randomUUID().replaceAll("-", "");
const outgoing = "TDB: Tanii 4000000000 dansnaas -2,900,000.25 MNT zarlaga hiigdej bolomjit uldegdel 0.00 bolloo. 11.24.26";
const incoming = "110*****02 has been credited with 2,900,000.25. Date: 2026-11-24. Remarks: Salary saving MONPAPOS Balance: 2,950,000.75,";
const debit = "110*****02 has been debited with 10,000.00. Date: 2026-11-24. Remarks: SHOP Balance: 2,940,000.75,";
const salary = "110*****02 has been credited with 3,000,000.00. Date: 2026-11-24. Remarks: Salary Balance: 5,940,000.75,";

function fixture() {
  const prior = applyNewBalance(createDefaultAppData(), { amount: 300, saveThisMonth: false,
    endDate: "2026-11-01", now: new Date("2026-10-01T02:00:00Z") });
  const active = applyNewBalance(prior, { amount: 3_000_100, saveThisMonth: false, endDate: "2026-12-21",
    now: new Date("2026-11-01T02:00:00Z") });
  active.settings.smsSender = "TDB";
  active.revenue.paydayKeep = 2000;
  active.loans = [{ id: "loan", amount: 4000, dueDate: "2026-12-01", note: "fixture", createdAt: instant.toISOString() }];
  const data = applySms(active,
    "TDB: Tanii 4000000000 dansnaas -100,000.00 MNT zarlaga hiigdej bolomjit uldegdel 2,900,100.25 bolloo. 11.23.26",
    new Date("2026-11-23T04:00:00Z")).data;
  data.expenses.push({ id: "bill", kind: "reserved", category: "bills", amount: 200,
    date: "2026-11-22", createdAt: "2026-11-22T03:00:00Z", note: "Fixture", billId: "bill" });
  return normalizeAppData(data);
}

function start(data: AppData): BankSwitchCommand {
  return { action: "start", cycleId: latestRevenue(data.revenue)!.id, operationId: id(), tdb: 2900100.25,
    fee: 100, opening: 50000.50, sender: "132525" };
}

function change(data: AppData, command: BankSwitchCommand, restored?: AppData) {
  const now = command.action === "start" ? instant : after;
  const next = transitionBankSwitch(data, command, now, { "spend/data.json": "a".repeat(64) });
  return next ? switchPayload({ data }, next, now, restored).data : data;
}

function relay(data: AppData, message: string, timestamp = message.startsWith("TDB:") ?
  "2026-11-24T03:01:00Z" : "2026-11-24T03:02:00Z", sender = message.startsWith("TDB:") ? "TDB" : "132525") {
  return applySms(data, message, after, null, timestamp, after, "relay", sender);
}

for (const order of [[outgoing, incoming], [incoming, outgoing]]) {
  test(`one-time switch preserves cycle, usage, daily plan and cash history, ${order[0] === outgoing ? "TDB" : "Golomt"} first`, () => {
    const before = fixture();
    const old = structuredClone(before);
    const begin = start(before);
    let data = change(before, begin);
    const confirm: BankSwitchCommand = { action: "confirm", operationId: id(), switchId: begin.operationId,
      cycleId: begin.cycleId, available: 2950000.75 };
    assert.equal(change(data, begin), data);
    assert.throws(() => change(data, start(before)));
    for (const message of order) {
      assert.throws(() => change(data, confirm));
      const result = relay(data, message);
      assert.equal(result.skipped, "bank_switch");
      assert.equal(result.expense, null);
      assert.equal(result.startedCycle, undefined);
      assert.equal(result.billPayment, undefined);
      assert.equal(result.transaction, undefined);
      data = normalizeAppData(JSON.parse(JSON.stringify(result.data)));
      assert.equal(relay(data, message).duplicate, true);
      assert.equal(relay(data, outgoing, "2026-11-23T03:01:00Z").data, data);
      assert.equal(bankBalanceOn(data, "2026-11-24")!.balance, 2900100.25);
    }
    assert.throws(() => change(data, { ...confirm, available: 1 }));
    data = change(data, confirm);
    assert.equal(change(data, confirm), data);
    assert.equal(data.bankSwitch?.status, "completed");
    assert.equal(data.bankSwitch?.difference, 0);
    assert.equal(data.bankSwitch?.budgetOffset, 49900.5);
    assert.equal(bankBalanceOn(data, "2026-11-23")!.balance, 2900100.25);
    assert.equal(bankBalanceOn(data, "2026-11-24")!.balance, 2950000.75);
    for (const key of ["budget", "archives", "expenses", "revenue", "loans", "wishes", "bankTransactions",
      "dailyBalances", "missingAmounts", "seenSmsKeys", "selfTax"] as const)
      assert.deepEqual(data[key], old[key], key);
    const mobile = (spend: AppData) => buildMobileSnapshot({ spend, now: after });
    const projected = mobile(data);
    const original = mobile(before);
    assert.deepEqual(projected.spend.survival, original.spend.survival);
    for (const key of ["leftover", "recoveryDays", "dailyLimit", "todayLeft", "foresee", "transactions", "loans"] as const)
      assert.deepEqual(projected.spend[key], original.spend[key], key);
    assert.equal(projected.spend.balanceComparison.currentBalance, 2950000.75);
    assert.ok(!("bankSwitch" in buildRealtimePayload(projected).spend));
    assert.equal(relay(data, incoming).duplicate, true);
    assert.equal(relay(data, incoming.replace("Remarks: ", "Remarks:  "), "2026-11-24T03:02:04Z").duplicate, true);
    assert.equal(relay(data, outgoing, "2026-11-24T03:01:04Z").data, data);
    assert.equal(relay(data, outgoing.replace("2,900,000.25", "123.00"), "2026-11-24T03:45:00Z").data, data);
    const carried = recordDailyBankBalance(data, "2026-11-25", new Date("2026-11-26T01:00:00Z"));
    assert.equal(carried.dailyBalances![0]!.balance, 2950000.75);
    assert.deepEqual(mobile(carried).spend.survival, original.spend.survival);
    const purchase = relay(data, debit, "2026-11-24T03:15:00Z");
    assert.equal(purchase.expense?.amount, 10000);
    assert.equal(purchase.data.missingAmounts, data.missingAmounts);
    assert.equal(mobile(purchase.data).spend.balanceComparison.currentBalance, 2940000.75);
    assert.equal(mobile(purchase.data).spend.survival.remaining, original.spend.survival.remaining - 10000);
    assert.equal(mobile(purchase.data).spend.dailyLimit, original.spend.dailyLimit);
    const next = relay(purchase.data, salary, "2026-11-24T03:16:00Z");
    assert.equal(next.startedCycle, true);
    assert.equal(next.data.revenue.entries[0]!.openingBalance, 5940000.75);
    assert.equal(next.data.archives.length, before.archives.length + 1);
    const undo: BankSwitchCommand = { ...confirm, action: "undo", operationId: id() };
    assert.throws(() => change(purchase.data, undo, before));
    const reverted = change(data, undo, before);
    assert.equal(change(reverted, undo, before), reverted);
    assert.equal(reverted.settings.smsSender, "TDB");
    assert.equal(relay(reverted, incoming).duplicate, true);
    assert.equal(bankBalanceOn(reverted, "2026-11-24")!.balance, 2900100.25);
    assert.deepEqual(before, old);
  });
}

for (const tdbFirst of [true, false]) {
  test(`recover an already sent transfer with different fee and nonzero TDB balance, ${tdbFirst ? "debit" : "credit"} first`, () => {
    const before = fixture();
    const begin = start(before);
    const pending = change(before, begin);
    const sent = outgoing.replace("2,900,000.25", "2,899,800.25").replace(" 0.00 bolloo", " 75.00 bolloo");
    const received = incoming.replace("2,900,000.25", "2,899,800.25").replace("2,950,000.75", "2,949,800.75");
    assert.equal(relay(pending, sent).skipped, "inactive_bank");
    assert.equal(relay(pending, received).skipped, "defer");
    const identity = { cycleId: begin.cycleId, switchId: begin.operationId };
    const correction = { ...identity, action: "correct", transfer: 2899800.25, tdbHeld: 75,
      fee: 225, operationId: id() } as const;
    assert.throws(() => change(pending, { ...correction, tdbHeld: -10 }));
    assert.throws(() => change(pending, { ...correction, fee: 1.001 }));
    assert.throws(() => change(pending, { ...correction, transfer: 0 }));
    assert.throws(() => change(pending, { ...correction, switchId: id() }));
    let data = change(pending, correction);
    assert.deepEqual({ ...data.bankSwitch, correction: undefined }, { ...pending.bankSwitch, correction: undefined });
    assert.equal(change(data, correction), data);
    assert.throws(() => change(data, { ...correction, fee: 150 }));
    assert.throws(() => change(data, { ...correction, operationId: id() }));
    const mobile = (spend: AppData) => buildMobileSnapshot({ spend, now: after }).spend;
    assert.equal(mobile(data).bankSwitch?.transfer, correction.transfer);
    assert.equal(mobile(data).bankSwitch?.fee, correction.fee);
    assert.equal(mobile(data).bankSwitch?.backups, undefined);
    assert.equal(relay(data, outgoing).data, data);
    assert.equal(relay(data, sent.replace(" 75.00 bolloo", " 75.01 bolloo")).data, data);
    assert.equal(relay(data, received, "2026-11-24T02:59:59Z").data, data);
    assert.equal(relay(data, sent, "2026-11-24T03:05:00Z", "untrusted").data, data);
    const confirm = { ...identity, action: "confirm", operationId: id(), correctionId: correction.operationId,
      available: 2949800.75 } as const;
    for (const message of tdbFirst ? [sent, received] : [received, sent]) {
      assert.throws(() => change(data, confirm));
      const isTdb = message === sent;
      // The original timestamp is still in the activation window even if retrieval comes days later.
      const result = applySms(data, message, after, null, isTdb ? "2026-11-24T03:01:00Z" : "2026-11-24T03:02:00Z",
        new Date("2026-11-27T00:00:00Z"), "balance-refresh", isTdb ? "TDB" : "132525");
      assert.equal(result.skipped, "bank_switch");
      data = normalizeAppData(JSON.parse(JSON.stringify(result.data)));
      assert.equal(relay(data, message).duplicate, true);
      assert.throws(() => change(data, { ...correction, operationId: id(), correctionId: correction.operationId, transfer: 5 }));
    }
    assert.throws(() => change(data, { ...confirm, correctionId: undefined }));
    assert.throws(() => change(data, { ...confirm, available: 1 }));
    const done = change(data, confirm);
    assert.equal(change(done, confirm), done);
    assert.equal(done.bankSwitch?.difference, 0);
    assert.equal(done.bankSwitch?.outgoing?.balance, 75);
    assert.equal(mobile(done).balanceComparison.currentBalance, confirm.available);
    assert.deepEqual(mobile(done).survival, mobile(before).survival);
    assert.equal(mobile(done).dailyLimit, mobile(before).dailyLimit);
    for (const key of ["revenue", "budget", "expenses", "bankTransactions", "dailyBalances", "archives",
      "loans", "missingAmounts", "seenSmsKeys"] as const) assert.deepEqual(done[key], before[key]);
    assert.equal(relay(done, received).duplicate, true);
    assert.equal(relay(done, sent, "2026-11-24T03:10:00Z").data, done);
    const purchase = relay(done, debit.replace("2,940,000.75", "2,939,800.75"), "2026-11-24T03:15:00Z");
    assert.equal(purchase.expense?.amount, 10000);
    assert.equal(mobile(purchase.data).survival.remaining, mobile(before).survival.remaining - 10000);
    const undone = change(done, { ...identity, action: "undo", operationId: id() }, before);
    assert.equal(relay(undone, sent, "2026-11-24T03:01:02Z").duplicate, true);
    assert.equal(mobile(undone).balanceComparison.currentBalance, mobile(before).balanceComparison.currentBalance);
  });
}

for (const tdbFirst of [true, false]) {
  test(`only an explicit switch-bound inbox scan can recover a pre-activation pair, TDB first: ${tdbFirst}`, () => {
    const before = fixture();
    const begin = start(before);
    const pending = change(before, begin);
    const identity = { cycleId: begin.cycleId, switchId: begin.operationId };
    const correction = { ...identity, action: "correct", transfer: 2900000.25, tdbHeld: 75,
      fee: 25, sender: "GolomtBank", receiptMinute: "2026-11-24T10:45", operationId: id() } as const;
    const sent = outgoing.replace(" 0.00 bolloo", " 75.00 bolloo");
    const received = incoming.replace("2,950,000.75", "2,950,010.75");
    const scan = (data: AppData, message: string, at = message === sent
      ? "2026-11-24T02:45:30Z" : "2026-11-24T02:46:04Z", switchId = begin.operationId,
      sender = message === sent ? "TDB" : "GolomtBank") =>
      applySms(data, message, after, null, at, after, "balance-refresh", sender, switchId);
    assert.equal(scan(pending, sent).data, pending);
    for (const receiptMinute of ["", "2026-11-23T10:59", "2026-11-24T12:01", "2026-11-31T11:00", "2026-11-24T10:45Z"])
      assert.throws(() => change(pending, { ...correction, receiptMinute }));
    let data = change(pending, correction);
    assert.equal(change(data, correction), data);
    assert.throws(() => change(data, { ...correction, receiptMinute: "2026-11-24T10:46" }));
    assert.equal(data.bankSwitch?.startedAt, pending.bankSwitch?.startedAt);
    assert.equal(data.bankSwitch?.expiresAt, pending.bankSwitch?.expiresAt);
    assert.deepEqual(data.bankSwitch?.backups, pending.bankSwitch?.backups);
    const mobile = (spend: AppData) => buildMobileSnapshot({ spend, now: after }).spend;
    assert.equal(mobile(data).bankSwitch?.startedAt, "2026-11-24T02:45:00.000Z");
    assert.equal(mobile(data).bankSwitch?.expiresAt, "2026-11-24T02:54:59.999Z");
    assert.equal(mobile(data).bankSwitch?.sender, "GolomtBank");
    assert.equal(scan(data, sent, "2026-11-24T02:44:59Z").data, data);
    assert.equal(scan(data, received, "2026-11-24T02:55:00Z").data, data);
    assert.equal(scan(data, sent, undefined, id()).data, data);
    assert.equal(scan(data, received, undefined, undefined, "132525").data, data);
    assert.equal(scan(data, received.replace("11-24", "11-23")).data, data);
    assert.equal(scan(data, sent.replace("75.00", "75.01"), undefined, undefined, "TDB").data, data);
    for (const message of tdbFirst ? [sent, received] : [received, sent]) {
      assert.equal(relay(data, message, "2026-11-24T02:46:00Z", message === sent ? "TDB" : "GolomtBank").data, data);
      const result = scan(data, message);
      assert.equal(result.skipped, "bank_switch");
      data = normalizeAppData(JSON.parse(JSON.stringify(result.data)));
      assert.equal(scan(data, message).duplicate, true);
      assert.throws(() => change(data, { ...correction, operationId: id(), correctionId: correction.operationId,
        receiptMinute: "2026-11-24T10:10" }));
    }
    assert.throws(() => change(data, { ...correction, operationId: id(), correctionId: correction.operationId, sender: "132525" }));
    const done = change(data, { ...identity, action: "confirm", operationId: id(), correctionId: correction.operationId,
      available: 2950010.75 });
    assert.equal(done.bankSwitch?.difference, 10);
    assert.equal(mobile(done).balanceComparison.currentBalance, 2950010.75);
    assert.deepEqual(mobile(done).survival, mobile(before).survival);
    assert.deepEqual(mobile(done).dailyLimit, mobile(before).dailyLimit);
    for (const key of ["revenue", "budget", "expenses", "bankTransactions", "dailyBalances", "archives",
      "loans", "missingAmounts", "seenSmsKeys"] as const) assert.deepEqual(done[key], before[key]);
    assert.equal(relay(done, received, "2026-11-24T02:46:04Z", "GolomtBank").duplicate, true);
    assert.equal(relay(done, sent, "2026-11-24T02:45:34Z").data, done);
    assert.equal(relay(done, debit.replace("2,940,000.75", "2,940,010.75"), "2026-11-24T03:13:00Z", "GolomtBank").expense?.amount, 10000);
    const undone = change(done, { ...identity, action: "undo", operationId: id() }, before);
    assert.equal(relay(undone, sent, "2026-11-24T02:45:33Z").duplicate, true);
  });
}

test("sender, time, direction, exact cents and explicit difference are checked before confirmation", () => {
  const before = fixture();
  const begin = start(before);
  const pending = change(before, begin);
  for (const result of [
    relay(pending, incoming, "2026-11-24T03:02:00Z", "99132525"),
    relay(pending, incoming, "2026-11-24T02:59:59Z"),
    relay(pending, incoming.replace("2,900,000.25", "2,900,000.26")),
    relay(pending, incoming.replace("11-24", "11-20")),
    relay(pending, outgoing.replace("0.00 bolloo", "7.00 bolloo")),
    relay(pending, debit), relay(pending, salary),
    relay(pending, incoming, "2026-11-25T03:04:00Z"),
    applySms(pending, incoming, after, null, undefined, after, "balance-refresh", "132525"),
  ]) assert.equal(result.data, pending);
  const feeSeparate = relay(pending, outgoing.replace(" 0.00 bolloo", " 100.00 bolloo")).data;
  const both = relay(feeSeparate, incoming.replace("2,950,000.75", "2,949,999.72")).data;
  const complete = change(both, { action: "confirm", cycleId: begin.cycleId, operationId: id(),
    switchId: begin.operationId, available: 2949999.72 });
  assert.equal(complete.bankSwitch?.difference, -1.03);
  assert.deepEqual(survivalSnapshot(complete.revenue, complete.expenses, after, complete),
    survivalSnapshot(before.revenue, before.expenses, after, before));
  const local = { ...before, updatedAt: "2026-11-25T08:00:00Z" };
  const merged = mergeAppData({ base: before, local, remote: complete, localUpdatedAt: local.updatedAt, remoteUpdatedAt: complete.updatedAt });
  assert.deepEqual(merged.bankSwitch, complete.bankSwitch);
  assert.equal(merged.settings.smsSender, "132525");
  assert.deepEqual((protectBankSwitch({ data: local }, { data: complete }) as { data: AppData }).data.bankSwitch, complete.bankSwitch);
  assert.throws(() => protectBankSwitch({ data: { ...before, revenue: { entries: [] } } }, { data: pending }));
  const reset = structuredClone(before);
  reset.revenue.entries[0]!.openingBalance = 1;
  assert.throws(() => protectBankSwitch({ data: reset }, { data: pending }));
  assert.throws(() => protectBankSwitch(pending, before));
});

test("zero fee and opening balance, named sender, paused tracking, and no prior SMS", () => {
  const data = applyNewBalance(createDefaultAppData(), { amount: 2900000.25, saveThisMonth: false,
    endDate: "2026-12-21", now: new Date("2026-11-03T02:00:00Z") });
  data.settings.trackingEnabled = false;
  const begin = { ...start(data), action: "start", opening: 0, fee: 0, tdb: 2900000.25, sender: "GolomtBank" } as const;
  const armed = change(data, begin);
  const receipt = incoming.replace("2,950,000.75", "2,900,000.25");
  const both = relay(relay(armed, outgoing).data, receipt, "2026-11-24T03:02:00Z", "Golomt Bank").data;
  const complete = change(both, { action: "confirm", cycleId: begin.cycleId, operationId: id(),
    switchId: begin.operationId, available: 2900000.25 });
  assert.equal(complete.settings.trackingEnabled, false);
  assert.equal(complete.bankSwitch?.difference, 0);
  assert.deepEqual(survivalSnapshot(data.revenue, data.expenses, after, data),
    survivalSnapshot(complete.revenue, complete.expenses, after, complete));
  assert.throws(() => change(data, { ...begin, fee: 0.001 }));
  assert.throws(() => change(data, { ...begin, tdb: 0 }));
});
