import assert from "node:assert/strict";
import { test } from "node:test";
import { hash, matches, type Commit, type JsonValue, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { createDefaultAppData, type BankTransaction, type Expense } from "../types";
import { diffActionLogs } from "./action-log";
import { handleExpenseWrite } from "./expense-create.server";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

test("manual expense creation keeps the same receipt after a lost response and a competing SMS", async (t) => {
  const coordinator = {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture",
  };
  const previous = Object.entries(coordinator).map(([key, value]) => {
    const original = process.env[key];
    process.env[key] = value;
    return [key, original] as const;
  });
  t.after(() => {
    for (const [key, original] of previous) {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });

  const at = "2026-12-02T08:00:00.000Z";
  const bank: BankTransaction = {
    id: "bank", direction: "expense", amount: 30.66, balance: 1234.5,
    date: "2026-12-02", occurredAt: at, recordedAt: at, note: "SMS receipt",
  };
  const defaults = createDefaultAppData();
  const data = { ...defaults, bankTransactions: [], legacyExtra: { keep: true } };
  const payload = (value: object) => JSON.parse(JSON.stringify({ updatedAt: at, data: value, migration: 1 })) as JsonValue;
  let head: Snapshot = {
    pathname: SPEND_BLOB_PATH, generation: "fixture", revision: 1, operationId: "bootstrap",
    updatedAt: at, deleted: false, hash: "fixture", payload: payload(data),
  };
  let receipt: Receipt | null = null;
  let competingSms = true;
  let disconnected = false;
  const attempts: Commit[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL, init?: RequestInit) => {
    assert.equal(input.origin, coordinator.COORDINATOR_URL);
    if (disconnected) throw new TypeError("Connection lost after commit");
    if (input.pathname === "/document") return Response.json({ snapshot: head });
    if (input.pathname === "/receipt") {
      assert.equal(input.searchParams.get("pathname"), SPEND_BLOB_PATH);
      return Response.json({ receipt: input.searchParams.get("operationId") === receipt?.snapshot.operationId ? receipt : null });
    }
    assert.equal(input.pathname, "/commit");
    const commit = JSON.parse(init?.body as string) as Commit;
    attempts.push(commit);
    assert.equal(commit.source, "ui");
    assert.equal(commit.pathname, SPEND_BLOB_PATH);
    if (competingSms) {
      competingSms = false;
      head = { ...head, revision: 2, payload: payload({ ...data, bankTransactions: [bank] }) };
    }
    if (!matches(head, commit.expected)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    const requestHash = await hash(commit);
    head = { ...head, operationId: commit.operationId, updatedAt: commit.updatedAt,
      revision: head.revision + 1, payload: commit.payload as JsonValue };
    receipt = { requestHash, snapshot: head };
    disconnected = true;
    throw new TypeError("Connection lost after commit");
  });

  const operationId = crypto.randomUUID().replaceAll("-", "");
  const command = { operationId, amount: 72.59, currency: "MNT", note: "  Lunch  ", category: "food", date: "2026-12-02" };
  const send = (body: object, headers?: HeadersInit) => handleExpenseWrite(new Request(
    "https://life.test/api/kotlin?module=expense-create", { method: "POST", headers, body: JSON.stringify(body) },
  ), "create");
  assert.equal((await send(command, { origin: "https://browser.test" })).status, 401);
  assert.equal((await send({ ...command, amount: 1.111 })).status, 400);
  assert.equal((await send({ ...command, differentSource: "false" })).status, 400);
  assert.equal((await send({ ...command, date: "2026-11-31" })).status, 400);
  assert.equal((await send({ ...command, category: "savings" })).status, 409);
  assert.equal((await send({ ...command, currency: "USD" })).status, 409);
  assert.equal(attempts.length, 0);

  const first = await send({ ...command, kind: "reserved", smsKey: bank.id, createdAt: "2000-01-01T00:00:00Z" });
  assert.equal(first.status, 503);
  const accepted = head.payload as unknown as { data: typeof defaults & { legacyExtra: object }; migration: number };
  const expense: Expense = { id: operationId, amount: 72.59, category: "food", note: "Lunch", date: "2026-12-02", createdAt: head.updatedAt };
  assert.deepEqual(accepted.data.expenses, [expense]);
  assert.deepEqual(accepted.data.bankTransactions, [bank]);
  assert.deepEqual(accepted.data.legacyExtra, { keep: true });
  assert.equal(accepted.migration, 1);
  assert.equal(attempts.length, 2);
  const logs = diffActionLogs(defaults, spendDataFromDocument(head.payload), { source: "ui", at: head.updatedAt });
  assert.ok(logs.some(row => row.id === `expense-added:${operationId}`));

  disconnected = false;
  head = { ...head, revision: 4, payload: payload({ ...accepted.data, settings: { ...data.settings, trackingEnabled: false } }) };
  assert.deepEqual(await (await send(command)).json(), { version: 1, ok: true, id: operationId });
  assert.equal((await send({ ...command, amount: 75 })).status, 409);
  assert.equal((await send({ ...command, operationId: "a".repeat(32) })).status, 409);
  assert.equal(attempts.length, 2);

  const linked = { ...expense, category: "bills", kind: "reserved", billId: "utility",
    billOccurrenceId: '["utility","2026-12-02"]', billLinkedExpense: true, billLinkOperationId: "original-link" };
  const sms = { ...expense, id: "sms", smsKey: bank.id };
  head = { ...head, revision: 5, payload: payload({ ...accepted.data, expenses: [linked, sms] }) };
  const before = spendDataFromDocument(head.payload);
  const update = (body: object) => handleExpenseWrite(new Request("https://life.test/api/kotlin?module=expense-source",
    { method: "POST", body: JSON.stringify(body) }), "source");
  const change = { operationId: "b".repeat(32), expenseId: operationId, date: expense.date, amount: expense.amount, differentSource: true };
  assert.equal((await update({ ...change, differentSource: null })).status, 400);
  assert.equal((await update({ ...change, expenseId: sms.id })).status, 409);
  assert.equal((await update({ ...change, amount: 72 })).status, 409);
  assert.equal((await update(change)).status, 503);
  disconnected = false;
  assert.deepEqual(await (await update(change)).json(), { version: 1, ok: true, id: change.operationId, differentSource: true });
  assert.equal((await update({ ...change, differentSource: false })).status, 409);
  assert.equal(attempts.length, 3);
  const after = spendDataFromDocument(head.payload);
  assert.deepEqual(after.expenses, [{ ...before.expenses[0], differentSource: true }, before.expenses[1]]);
  assert.deepEqual(after.bankTransactions, before.bankTransactions);
  assert.deepEqual(diffActionLogs(before, after, { source: "ui" }).map(row => row.type), ["expense_updated"]);

  const restore = { ...change, operationId: "d".repeat(32), differentSource: false };
  assert.equal((await update(restore)).status, 503);
  disconnected = false;
  assert.deepEqual(await (await update(restore)).json(), { version: 1, ok: true, id: restore.operationId, differentSource: false });
  assert.deepEqual(spendDataFromDocument(head.payload).expenses, before.expenses);

  const external = { ...command, operationId: "c".repeat(32), differentSource: true };
  assert.equal((await send(external)).status, 503);
  disconnected = false;
  assert.deepEqual(await (await send(external)).json(), { version: 1, ok: true, id: external.operationId, differentSource: true });
  assert.equal((await send({ ...external, differentSource: false })).status, 409);
  assert.equal(spendDataFromDocument(head.payload).expenses[0].differentSource, true);
});
