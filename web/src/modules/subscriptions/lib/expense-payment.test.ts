import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { createDefaultAppData, type AppData, type Expense } from "@/modules/spend/types";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { hourlyForecasts, occurrenceId } from "./calc";
import { finishExpenseBillPayment, handleExpenseBillPayment } from "./expense-payment.server";
import { billEditing } from "./mobile.server";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type Bill, type SubscriptionsData } from "./types";

test("expense bill payments recover partial writes and protect a concurrently changed bill", async (t) => {
  const environment = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture" };
  for (const [key, value] of Object.entries(environment)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const billsPath = "subscriptions/data.json";
  const createdAt = "2026-11-25T00:00:00.000Z";
  const date = "2026-11-25";
  const source: Expense = { id: "debit", amount: 1234.56, date, createdAt, category: "other", note: "  power  ", smsKey: "bank" };
  const second = { ...source, id: "second", note: "second", smsKey: undefined, category: "food" };
  const loan: Expense = { ...second, id: "loan", kind: "loan" };
  const spend: AppData = { ...createDefaultAppData(), expenses: [source, second, loan], bankTransactions: [
    { id: "bank", direction: "expense", amount: source.amount, balance: 4321.09, date,
      occurredAt: createdAt, recordedAt: createdAt, note: source.note },
  ] };
  const bill: Bill = { id: "power", name: "Power", amount: 1250, category: "Utilities", frequency: "monthly",
    anchorDay: 30, nextDue: "2026-11-30", paused: false, autopay: false, notes: "", essential: true,
    coverFromLeftoverDue: "2026-11-30", serviceWindow: { kind: "calendar" } };
  const bills: SubscriptionsData = { ...createDefaultSubscriptionsData(), bills: [bill] };
  function head(pathname: string, data: unknown): Snapshot {
    return { pathname, generation: "generation-test", revision: 1, operationId: "operation-initial", hash: "test",
      deleted: false, updatedAt: createdAt, payload: JSON.parse(JSON.stringify({ data, extra: "keep" })) };
  }
  const documents = new Map([[SPEND_BLOB_PATH, head(SPEND_BLOB_PATH, spend)], [billsPath, head(billsPath, bills)]]);
  const receipts = new Map<string, Receipt>();
  const doc = <T,>(pathname: string) => documents.get(pathname)!.payload as { data: T; extra: string };
  const spendDoc = () => doc<AppData>(SPEND_BLOB_PATH);
  const billsDoc = () => doc<SubscriptionsData>(billsPath);
  let billsUnavailable = true;
  let changeBillBeforeCommit = false;
  t.mock.method(globalThis, "fetch", async (target: URL, init?: RequestInit) => {
    assert.equal(target.origin, environment.COORDINATOR_URL);
    const pathname = target.searchParams.get("pathname")!;
    if (target.pathname === "/receipt") return Response.json({
      receipt: receipts.get(`${pathname}:${target.searchParams.get("operationId")}`) ?? null,
    });
    if (target.pathname === "/document") return Response.json({ snapshot: documents.get(pathname) });
    assert.equal(target.pathname, "/commit");
    const commit = JSON.parse(init!.body as string) as Commit;
    const key = `${commit.pathname}:${commit.operationId}`;
    const accepted = receipts.get(key);
    if (accepted) {
      if (accepted.requestHash === JSON.stringify(commit)) return Response.json({ snapshot: accepted.snapshot });
      return Response.json({ error: "operation_reused" }, { status: 409 });
    }
    if (commit.pathname === billsPath && billsUnavailable) return Response.json({ error: "unavailable" }, { status: 503 });
    if (commit.pathname === billsPath && changeBillBeforeCommit) {
      changeBillBeforeCommit = false;
      const existing = documents.get(billsPath)!;
      const { data } = billsDoc();
      documents.set(billsPath, { ...existing, revision: existing.revision + 1,
        payload: JSON.parse(JSON.stringify({ ...billsDoc(), data: { ...data,
          bills: data.bills.map(row => ({ ...row, notes: "changed elsewhere" })) } })) });
      const spendHead = documents.get(SPEND_BLOB_PATH)!;
      documents.set(SPEND_BLOB_PATH, { ...spendHead, revision: spendHead.revision + 1,
        payload: JSON.parse(JSON.stringify({ ...spendDoc(), data: { ...spendDoc().data,
          expenses: spendDoc().data.expenses.map(row => row.id === second.id ? { ...row, note: "new note" } : row) } })) });
    }
    const before = documents.get(commit.pathname)!;
    if (!matches(before, commit.expected)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    const snapshot = { ...before, revision: before.revision + 1, operationId: commit.operationId,
      payload: commit.payload as Snapshot["payload"], updatedAt: commit.updatedAt };
    documents.set(commit.pathname, snapshot);
    receipts.set(key, { requestHash: JSON.stringify(commit), snapshot });
    return Response.json({ snapshot });
  });

  const send = (body: object) => handleExpenseBillPayment(new Request("https://life.test/api/kotlin?module=expense-bill-payment", {
    method: "POST", body: JSON.stringify(body),
  }));
  const change = { operationId: crypto.randomUUID(), billId: bill.id, dueDate: bill.nextDue,
    expenseId: source.id, amount: source.amount, date };
  assert.equal(billEditing(bills, true).items[0].paymentDue, change.dueDate);
  assert.equal((await send({ ...change, amount: change.amount + 1 })).status, 409);
  assert.equal((await send({ ...change, expenseId: loan.id })).status, 409);
  assert.equal((await send({ ...change, differentSource: true })).status, 409);
  assert.equal((await send({ ...change, differentSource: "true" })).status, 400);
  assert.equal(receipts.size, 0);

  assert.equal((await send(change)).status, 503);
  const linkedHead = documents.get(SPEND_BLOB_PATH)!;
  const occurrence = occurrenceId(bill.id, change.dueDate);
  assert.equal(billsDoc().data.payments.length, 0);
  assert.equal(spendDoc().data.expenses[0].billOccurrenceId, occurrence);
  assert.equal(receipts.size, 1);

  billsUnavailable = false;
  assert.equal(await finishExpenseBillPayment(linkedHead), true);
  assert.equal((await send(change)).status, 200);
  assert.equal((await send({ ...change, expenseId: second.id })).status, 409);
  assert.equal((await send({ ...change, operationId: crypto.randomUUID(), expenseId: second.id })).status, 409);
  assert.equal(receipts.size, 2);
  assert.equal(billsDoc().data.payments.length, 1);
  const [payment] = billsDoc().data.payments;
  assert.deepEqual({ occurrence: payment.occurrenceId, amount: payment.amount, paidOn: payment.paidOn, period: payment.periodStart },
    { occurrence, amount: source.amount, paidOn: source.date, period: "2026-11-01" });
  assert.equal(billsDoc().data.bills[0].nextDue, "2026-12-30");
  assert.equal(billsDoc().data.bills[0].coverFromLeftoverDue, undefined);
  assert.equal(billsDoc().extra, "keep");
  assert.equal(spendDoc().extra, "keep");
  assert.deepEqual(spendDoc().data.bankTransactions, spend.bankTransactions);
  assert.deepEqual(spendDoc().data.expenses[0], { ...source, category: "bills", kind: "reserved",
    billId: bill.id, billOccurrenceId: occurrence, billLinkedExpense: true, billLinkOperationId: change.operationId });

  const next = { ...change, operationId: crypto.randomUUID(), dueDate: payment.nextDue, expenseId: second.id, differentSource: true };
  changeBillBeforeCommit = true;
  assert.equal((await send(next)).status, 409);
  assert.equal((await send(next)).status, 409);
  assert.equal(billsDoc().data.payments.length, 1);
  assert.equal(billsDoc().data.bills[0].notes, "changed elsewhere");
  const restored = spendDoc().data.expenses[1];
  assert.equal(restored.category, second.category);
  assert.equal(restored.kind, second.kind);
  assert.equal(restored.note, "new note");
  assert.equal(restored.billOccurrenceId, undefined);
  assert.equal(restored.differentSource, undefined);
  const accepted = { ...next, operationId: crypto.randomUUID() };
  assert.equal((await send(accepted)).status, 200);
  assert.equal((await send({ ...accepted, differentSource: false })).status, 409);
  assert.equal(spendDoc().data.expenses[1].differentSource, true);
  assert.equal(billsDoc().data.payments.length, 2);

  const hourly = normalizeSubscriptionsData({ bills: [{ ...bill, frequency: "hourly", currency: "USD",
    amount: 0.35, hourlyCredit: { balance: "10.25", threshold: "1", rate: ".25", observedAt: "2026-11-24T23:00:00.000Z" } }] });
  const [item] = billEditing(hourly, true, true).hourlyItems!;
  assert.equal(item.paymentDue, hourly.bills[0].nextDue);
  assert.equal(billEditing(hourly, false, true).hourlyItems![0].paymentDue, undefined);
  const paused = { ...hourly, bills: [{ ...hourly.bills[0], paused: true }] };
  assert.equal(billEditing(paused, true, true).hourlyItems![0].paymentDue, undefined);
  documents.set(SPEND_BLOB_PATH, head(SPEND_BLOB_PATH, spend));
  documents.set(billsPath, head(billsPath, paused));
  const refill = { ...change, operationId: crypto.randomUUID(), dueDate: item.paymentDue };
  assert.equal((await send(refill)).status, 409);
  documents.set(billsPath, head(billsPath, hourly));
  changeBillBeforeCommit = true;
  assert.equal((await send(refill)).status, 409);
  assert.deepEqual(spendDoc().data.expenses[0], source);
  const retry = { ...refill, operationId: crypto.randomUUID() };
  billsUnavailable = true;
  assert.equal((await send(retry)).status, 503);
  billsUnavailable = false;
  assert.equal((await send(retry)).status, 200);
  assert.equal((await send(retry)).status, 200);
  assert.equal((await send({ ...retry, operationId: crypto.randomUUID() })).status, 409);
  const saved = normalizeSubscriptionsData(billsDoc().data);
  assert.equal(saved.payments.length, 1);
  assert.equal(saved.payments[0].amount, source.amount);
  assert.equal(saved.payments[0].occurrenceId, spendDoc().data.expenses[0].billOccurrenceId);
  assert.deepEqual(saved.bills[0].hourlyCredit, hourly.bills[0].hourlyCredit);
  assert.deepEqual(saved.payments[0].hourlyExpense?.refill, { amount: "0.35", currency: "USD" });
  assert.equal(hourlyForecasts(saved)[0].bill.hourlyCredit?.balance, "10.35");
  const updated = billEditing(saved, true, true).hourlyItems![0];
  assert.equal(updated.paymentDue, saved.bills[0].nextDue);
  assert.deepEqual(updated.projectedCredit, { balance: "10.35", observedAt: "2026-11-25T00:00:00.000Z" });
  assert.equal(updated.fields.hourlyCredit?.balance, "10.25");
  assert.deepEqual(spendDoc().data.bankTransactions, spend.bankTransactions);
  assert.equal(spendDoc().data.expenses.length, spend.expenses.length);
});
