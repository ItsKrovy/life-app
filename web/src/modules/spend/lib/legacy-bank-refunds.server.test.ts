import assert from "node:assert/strict";
import { test } from "node:test";
import { RevisionConflict } from "@/lib/coordinator-client";
import { createDefaultAppData, type AppData, type BankTransaction, type Expense } from "../types";
import { normalizeAppData } from "./appData";
import { createCycleArchive } from "./archive";
import { prepareLegacyBankRefundWrite, preserveLegacyBankRefunds } from "./legacy-bank-refunds.server";

const linkedAt = "2026-11-01T08:00:00.000Z";
const debit: BankTransaction = { id: "debit", direction: "expense", amount: 45.67, balance: 110,
  date: "2026-11-01", occurredAt: linkedAt, recordedAt: linkedAt, note: "Shop" };
const credit: BankTransaction = { ...debit, direction: "income", id: "credit", balance: 155.67, note: "Refund" };
const expense: Expense = { id: "expense", smsKey: debit.id, amount: 46, date: debit.date, category: "food",
  createdAt: linkedAt, note: "Shop", refundedAt: linkedAt };
const links = [{ id: debit.id, creditId: credit.id, linkedAt }];
const oldShape: AppData = { ...createDefaultAppData(), bankTransactions: [credit, debit], expenses: [expense] };
const saved: AppData = { ...oldShape, bankRefundLinks: links };

test("older Web saves retain SMS pairs during unrelated edits and cycle rollover, including bank-only debits", () => {
  const edit = { ...oldShape, settings: { ...oldShape.settings, trackingEnabled: false }, customField: "keep" };
  assert.deepEqual(preserveLegacyBankRefunds(edit, saved), { ...edit, bankRefundLinks: links });
  const rollover = { ...edit, expenses: [], archives: [createCycleArchive(edit)] };
  assert.deepEqual(preserveLegacyBankRefunds(rollover, saved), { ...rollover, bankRefundLinks: links });
  const bankOnly = { ...edit, expenses: [] };
  assert.deepEqual(preserveLegacyBankRefunds(bankOnly, { ...saved, expenses: [] }), { ...bankOnly, bankRefundLinks: links });
  const { bankRefundLinks: _removed, ...legacyReset } = normalizeAppData(createDefaultAppData());
  assert.equal(preserveLegacyBankRefunds(legacyReset, saved), legacyReset);
  const reset = { ...legacyReset, bankRefundLinks: [] };
  assert.equal(preserveLegacyBankRefunds(reset, saved), reset);
  assert.equal(preserveLegacyBankRefunds(edit, oldShape), edit);
});

test("older Web saves cannot delete linked purchases or receipts, undo their marks or reuse the credit", () => {
  for (const edit of [
    { expenses: [] }, { bankTransactions: [credit] }, { bankTransactions: [debit] },
    { bankTransactions: [debit, { ...credit, balance: 0 }] },
    { expenses: [{ ...expense, refundedAt: undefined }] },
    { expenses: [{ ...expense, refundAmount: debit.amount, refundReceivedOn: debit.date }] },
    { expenses: [expense, { ...expense, id: "recovery", kind: "recovery", smsKey: credit.id }] },
    { incomeBetFlags: [{ id: credit.id, flagged: true, updatedAt: linkedAt }] },
  ]) assert.throws(() => preserveLegacyBankRefunds({ ...oldShape, ...edit }, saved), /дахин ачаална/);
});

test("a retried older save uses its own accepted links after a later unlink and rejects an unrelated stale revision", async t => {
  for (const [key, value] of Object.entries({
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture",
  })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  const expected = { generation: "fixture", revision: 4 };
  const context = { operationId: "pending-operation", expected, updatedAt: linkedAt };
  const original = { ...expected, payload: { data: saved } };
  let head = original;
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    assert.equal(url.origin, "https://coordinator.test");
    if (url.pathname === "/document") return Response.json({ snapshot: head });
    assert.equal(url.pathname, "/receipt");
    return Response.json({ receipt: url.searchParams.get("operationId") === context.operationId
      ? { snapshot: { ...original, revision: 5 } } : null });
  });
  assert.deepEqual(await prepareLegacyBankRefundWrite(oldShape, context), saved);
  head = { ...original, revision: 6, payload: { data: { ...saved, bankRefundLinks: [] } } };
  assert.deepEqual(await prepareLegacyBankRefundWrite(oldShape, context), saved);
  await assert.rejects(prepareLegacyBankRefundWrite(oldShape, { ...context, operationId: "unrelated-operation" }), RevisionConflict);
});
