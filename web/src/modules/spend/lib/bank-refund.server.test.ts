import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { createDefaultAppData, type BankTransaction, type Expense } from "../types";
import { handleBankRefund, runBankRefund } from "./bank-refund.server";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

test("SMS refund commands preserve original data and survive races, lost responses and stale undo", async t => {
  for (const [key, value] of Object.entries({
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture",
  })) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }

  const at = "2026-11-09T00:00:00.000Z";
  const debit: BankTransaction = { id: "debit", direction: "expense", amount: 42.56, date: "2026-11-09",
    occurredAt: at, recordedAt: at, note: "Shop", balance: 122.44 };
  const credit: BankTransaction = { ...debit, id: "credit", direction: "income", note: "Reversal", balance: 165,
    occurredAt: "2026-11-09T00:02:00.000Z" };
  const expense: Expense = { id: "purchase", smsKey: debit.id, amount: 43, category: "food",
    note: debit.note, date: debit.date, createdAt: at };
  const defaults = createDefaultAppData();
  const archive = { id: "archive", archivedAt: at, revenue: defaults.revenue, budget: defaults.budget,
    selfTax: defaults.selfTax, loans: [], expenses: [{ ...expense, futureField: "preserve" }] };
  const initial = { ...defaults, archives: [archive], bankTransactions: [credit, debit], updatedAt: at };
  const payload = (data: object) => JSON.parse(JSON.stringify({ data, updatedAt: at, legacyEnvelopeField: 2,
    expenseSourceHash: "previous-operation" }));
  let head: Snapshot = {
    pathname: SPEND_BLOB_PATH, generation: "fixture", revision: 1, operationId: "bootstrap", hash: "initial",
    updatedAt: at, deleted: false, payload: payload(initial),
  };
  const received = new Map<string, Receipt>();
  const current = () => spendDataFromDocument(head.payload);
  const extra = { ...credit, id: "other-credit" };
  const concurrent = { ...initial, bankTransactions: [extra, credit, debit], legacyDataField: 3,
    quickCommand: "previous-command", lifeInboxReminder: "previous-reminder", lifeTrackingState: "previous-state" };
  let loseConnection = true;
  let attemptedWrites = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, "https://coordinator.test");
    if (url.pathname === "/receipt") {
      assert.equal(url.searchParams.get("pathname"), SPEND_BLOB_PATH);
      return Response.json({ receipt: received.get(url.searchParams.get("operationId")!) ?? null });
    }
    if (url.pathname === "/document") return Response.json({ snapshot: head });
    assert.equal(url.pathname, "/commit");
    const commit = JSON.parse(init.body as string) as Commit;
    assert.equal(commit.pathname, SPEND_BLOB_PATH);
    assert.equal(commit.source, "ui");
    if (++attemptedWrites === 1)
      head = { ...head, revision: 2, payload: payload(concurrent) };
    if (!matches(head, commit.expected)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    head = { ...head, revision: head.revision + 1, operationId: commit.operationId,
      updatedAt: commit.updatedAt, payload: commit.payload as Snapshot["payload"] };
    received.set(commit.operationId, { snapshot: head, requestHash: JSON.stringify(commit) });
    if (loseConnection) {
      loseConnection = false;
      throw new TypeError("Lost response");
    }
    return Response.json({ snapshot: head });
  });

  const send = (body: object, headers?: HeadersInit) => handleBankRefund(new Request(
    "https://life.test/api/kotlin?module=bank-refund", { method: "POST", headers, body: JSON.stringify(body) },
  ));
  const change = { operationId: "a".repeat(32), debitId: debit.id, creditId: credit.id, linked: true };
  assert.equal((await send(change, { origin: "https://browser.test" })).status, 401);
  for (const invalid of [
    { operationId: "invalid" }, { debitId: "" }, { creditId: debit.id }, { linked: "true" }, { amount: 42.56 },
    { expectedLinkedAt: at }, { linked: false }, { linked: false, expectedLinkedAt: "bad-date" },
  ]) assert.equal((await send({ ...change, ...invalid })).status, 400);
  assert.equal((await send({ ...change, creditId: "unknown" })).status, 409);
  assert.equal(attemptedWrites, 0);

  const response = await send({ ...change, expectedLinkedAt: null });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { version: 1, ok: true, id: change.operationId });
  const linkedAt = head.updatedAt;
  const written = head.payload as unknown as { data: typeof concurrent; legacyEnvelopeField: number };
  assert.equal(written.legacyEnvelopeField, 2);
  assert.equal(written.data.legacyDataField, 3);
  assert.equal("expenseSourceHash" in written, false);
  assert.equal("quickCommand" in written.data || "lifeInboxReminder" in written.data || "lifeTrackingState" in written.data, false);
  assert.deepEqual(written.data.bankTransactions, concurrent.bankTransactions);
  assert.deepEqual(written.data.archives, [{ ...archive, expenses: [{ ...archive.expenses[0], refundedAt: linkedAt }] }]);
  assert.deepEqual(current().bankRefundLinks, [{ id: debit.id, creditId: credit.id, linkedAt }]);
  assert.equal(await runBankRefund(change), change.operationId);
  assert.equal((await send({ ...change, creditId: extra.id })).status, 409);
  assert.equal(received.size, 1);

  const undo = { ...change, operationId: "b".repeat(32), linked: false, expectedLinkedAt: linkedAt };
  assert.equal((await send(undo)).status, 200);
  assert.deepEqual((head.payload as unknown as typeof written).data.archives, [archive]);
  assert.equal(current().bankRefundLinks?.length ?? 0, 0);
  assert.equal((await send(change)).status, 200);
  assert.equal(current().bankRefundLinks?.length ?? 0, 0);
  assert.equal((await send({ ...change, operationId: "c".repeat(32) })).status, 200);
  assert.equal((await send({ ...undo, operationId: "d".repeat(32) })).status, 409);
  assert.equal((await send(undo)).status, 200);
  assert.equal(current().bankRefundLinks?.length, 1);
  assert.equal(received.size, 3);

  // A late debit may only have a bank receipt. Linking never fabricates an expense.
  const late = { ...debit, id: "bank-only" };
  const data = { ...current(), bankTransactions: [...current().bankTransactions!, late] };
  head = { ...head, revision: head.revision + 1, payload: payload(data) };
  const bankOnly = { ...change, operationId: "e".repeat(32), debitId: late.id };
  assert.equal((await send(bankOnly)).status, 409);
  assert.equal((await send({ ...bankOnly, creditId: extra.id })).status, 200);
  assert.equal(current().bankRefundLinks?.length, 2);
  assert.deepEqual(current().expenses, []);
  assert.deepEqual(current().archives, data.archives);

  // Cached manual metadata may survive an old client's removal of the mark.
  const stale = { ...expense, refundAmount: 43, refundReceivedOn: expense.date };
  head = { ...head, revision: head.revision + 1, payload: payload({ ...initial, archives: [], expenses: [stale] }) };
  const fresh = { ...change, operationId: "f".repeat(32) };
  assert.equal((await send(fresh)).status, 409);
  assert.equal(current().expenses[0].refundedAt, undefined);
  head = { ...head, revision: head.revision + 1, payload: payload({ ...initial, archives: [], expenses: [expense] }) };
  assert.equal((await send(fresh)).status, 200);
  assert.equal(current().expenses[0].refundedAt, head.updatedAt);
  assert.equal(current().expenses[0].refundAmount, undefined);
});
