import assert from "node:assert/strict";
import { test } from "node:test";
import { hash, matches, type Commit, type Snapshot } from "@/lib/storage-protocol";
import { canEditTransactionCategory, handleExpenseCategory } from "./expense-category.server";
import { buildSpendView } from "./mobile-snapshot";
import { SPEND_BLOB_PATH } from "./paths";
import { createDefaultAppData, type BankTransaction, type Expense } from "../types";

test("category edits retry safely, preserve concurrent spending data, and reject stale edits", async (t) => {
  const oldFetch = globalThis.fetch;
  const config = {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test",
    COORDINATOR_SECRET: "fixture",
  };
  const previous = Object.entries(config).map(([key, value]) => {
    const old = process.env[key];
    process.env[key] = value;
    return [key, old] as const;
  });
  t.after(() => {
    globalThis.fetch = oldFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const at = "2026-11-24T08:00:00.000Z";
  const row: Expense = {
    id: "expense-1", category: "other", note: "Original merchant", amount: 65.42,
    date: "2026-11-24", createdAt: at, smsKey: "sms-1",
  };
  const held: Expense = { ...row, id: "reserve", smsKey: undefined, category: "bills", kind: "reserved" };
  const older: Expense = { ...row, id: "older", smsKey: undefined, date: "2026-11-22", createdAt: "2026-11-22T07:00:00.000Z" };
  const defaults = createDefaultAppData();
  const archive = { id: "old-cycle", archivedAt: at, revenue: defaults.revenue, budget: defaults.budget,
    selfTax: defaults.selfTax, expenses: [older], loans: [] };
  const debit: BankTransaction = { id: "unmatched-debit", direction: "expense", amount: 400_000, balance: 1_500_000,
    date: "2026-11-23", occurredAt: at, recordedAt: at, note: "" };
  const credit: BankTransaction = { ...debit, id: "unmatched-credit", direction: "income" };
  const initial = { ...defaults, expenses: [row, held], archives: [archive], bankTransactions: [debit, credit], updatedAt: at };
  const concurrent = { ...row, id: "expense-2", smsKey: "sms-2", amount: 22 };
  const payload = (data: object) => JSON.parse(JSON.stringify({ updatedAt: at, data })) as Snapshot["payload"];
  let head: Snapshot = {
    pathname: SPEND_BLOB_PATH, generation: "fixture", revision: 1, operationId: "original-operation", updatedAt: at,
    deleted: false, hash: "fixture", payload: payload(initial),
  };
  let concurrentWrite = true;
  let loseAcknowledgement = true;
  let lastWrite: Commit | undefined;
  const receipts = new Map<string, { requestHash: string; snapshot: Snapshot }>();
  const unexpected: unknown[] = [];
  globalThis.fetch = async (target, request) => {
    const url = new URL(String(target));
    try {
      assert.equal(url.origin, config.COORDINATOR_URL);
      if (url.pathname === "/receipt") {
        assert.equal(url.searchParams.get("pathname"), SPEND_BLOB_PATH);
        return Response.json({ receipt: receipts.get(url.searchParams.get("operationId")!) ?? null });
      }
      if (url.pathname === "/document") return Response.json({ snapshot: head });
      assert.equal(url.pathname, "/commit");
      const commit: Commit = JSON.parse(request!.body as string);
      assert.equal(commit.pathname, SPEND_BLOB_PATH);
      assert.equal(commit.source, "ui");
      const requestHash = await hash(commit);
      const receipt = receipts.get(commit.operationId);
      if (receipt) {
        assert.equal(receipt.requestHash, requestHash);
        return Response.json({ snapshot: receipt.snapshot });
      }
      if (concurrentWrite) {
        concurrentWrite = false;
        head = { ...head, revision: 2, payload: payload({
          ...initial, expenses: [row, held, concurrent], optionalLegacyField: true,
        }) };
      }
      if (!matches(head, commit.expected))
        return Response.json({ error: "revision_conflict" }, { status: 409 });
      lastWrite = commit;
      head = { ...head, revision: head.revision + 1, payload: commit.payload as Snapshot["payload"],
        operationId: commit.operationId, updatedAt: commit.updatedAt, hash: requestHash };
      receipts.set(commit.operationId, { requestHash, snapshot: head });
      if (loseAcknowledgement) {
        loseAcknowledgement = false;
        throw new TypeError("Lost acknowledgement");
      }
      return Response.json({ snapshot: head });
    } catch (error) {
      if (!(error instanceof TypeError)) unexpected.push(error);
      throw error;
    }
  };

  const save = (body: object, headers?: HeadersInit) => handleExpenseCategory(new Request(
    "https://life.test/api/kotlin?module=expense-category",
    { method: "POST", headers, body: JSON.stringify(body) },
  ));
  const change = { operationId: crypto.randomUUID(), expenseId: row.id, expectedCategory: "other", category: "food" };
  assert.equal((await save(change, { origin: "https://browser.test" })).status, 401);
  assert.equal((await save({ ...change, expenseId: held.id, expectedCategory: "bills" })).status, 409);
  assert.equal((await save({ ...change, category: "savings" })).status, 409);
  assert.equal(receipts.size, 0);

  assert.deepEqual(await (await save(change)).json(), { ok: true, category: "food" });
  const written = (lastWrite!.payload as { data: typeof initial & { optionalLegacyField: boolean } }).data;
  assert.deepEqual(written.expenses, [{ ...row, category: "food" }, JSON.parse(JSON.stringify(held)), concurrent]);
  assert.deepEqual(written.budget, initial.budget);
  assert.equal(written.optionalLegacyField, true);
  assert.equal(receipts.size, 1);

  assert.equal((await save({ ...change, operationId: crypto.randomUUID(), category: "transport" })).status, 409);
  assert.equal((await save({ ...change, operationId: crypto.randomUUID(), expectedCategory: "food", category: "transport" })).status, 200);
  assert.equal((await save(change)).status, 200);
  assert.equal((await save({ ...change, category: "shopping" })).status, 409);
  assert.equal((lastWrite!.payload as { data: typeof initial }).data.expenses[0]?.category, "transport");
  assert.equal(receipts.size, 2);

  const financialView = (data: typeof initial) => buildSpendView(data, new Date("2026-11-24T12:00:00Z"));
  const priorView = financialView(initial);
  assert.equal(priorView.transactions.filter(canEditTransactionCategory).some(tx => tx.id === older.id), true);
  assert.equal(priorView.transactions.filter(canEditTransactionCategory).some(tx => tx.id === debit.id), true);
  assert.equal(priorView.transactions.filter(canEditTransactionCategory).some(tx => tx.id === credit.id), false);

  const archivedEdit = { ...change, operationId: crypto.randomUUID(), expenseId: older.id, category: "shopping" };
  assert.equal((await save(archivedEdit)).status, 200);
  const labelEdit = { ...change, operationId: crypto.randomUUID(), expenseId: debit.id, bankOnly: true };
  assert.equal((await save(labelEdit)).status, 200);
  assert.equal((await save(labelEdit)).status, 200);
  assert.equal((await save({ ...labelEdit, operationId: crypto.randomUUID(), expenseId: credit.id })).status, 409);
  assert.equal((await save({ ...labelEdit, operationId: crypto.randomUUID(), category: "shopping" })).status, 409);
  const labeled = (lastWrite!.payload as { data: typeof initial }).data;
  assert.equal(labeled.archives[0]?.expenses[0]?.category, "shopping");
  assert.deepEqual(labeled.bankTransactions, [debit, credit]);
  const labeledView = financialView(labeled);
  const receiptRow = labeledView.transactions.find(tx => tx.id === debit.id);
  assert.equal(receiptRow?.category, "food");
  assert.equal(receiptRow?.bankCategorized, true);
  assert.equal(labeled.expenses.some(tx => tx.id === debit.id), false);
  assert.equal(receipts.size, 4);
  assert.deepEqual(unexpected, []);
});
