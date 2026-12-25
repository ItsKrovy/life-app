import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { normalizePlannerSettings } from "@/modules/savings/lib/defaults";
import { PLANNER_BLOB_PATH, plannerSettingsFromDocument } from "@/modules/savings/lib/planner-blob";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import { createDefaultAppData, type Expense } from "../types";
import { applyNewBalance } from "./archive";
import { applyLoanChange, parseFinanceChange, type LoanChange } from "./finance-allocation";
import { finishFinanceDeposit, handleFinanceAllocation } from "./finance-allocation.server";
import { loanRemaining, summarizeLoans } from "./loans";
import { thisMonthTotal } from "./stats";
import { survivalSnapshot } from "./revenue";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

test("finance allocation preserves bank amounts and cash across retries, repayments and planner conflicts", async t => {
  for (const [key, value] of Object.entries({
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://fixture.test", COORDINATOR_SECRET: "fixture", OPENAI_API_KEY: "fixture",
  })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-15T01:00:00Z") });
  const now = new Date(2026, 11, 15, 9);
  const date = "2026-12-15";
  const updatedAt = "2026-12-15T00:00:00.000Z";
  const seeded = applyNewBalance(createDefaultAppData(), { amount: 3000, endDate: "2026-12-31", now, saveThisMonth: false });
  const expense: Expense = { id: "loan-debit", amount: 51, date, createdAt: updatedAt, category: "food",
    note: "PRIVATE RECEIPT MEMO", smsKey: "bank" };
  const savingsExpense: Expense = { ...expense, id: "savings-debit", smsKey: undefined, amount: 100.75 };
  const racedExpense: Expense = { ...savingsExpense, id: "raced-debit", amount: 10 };
  seeded.expenses = [expense, savingsExpense, racedExpense];
  seeded.bankTransactions = [{ id: "bank", direction: "expense", amount: 50.73, date, balance: 2949.27,
    occurredAt: updatedAt, recordedAt: updatedAt, sequence: 0, note: expense.note }];
  const settings = normalizePlannerSettings({ balance: 500 });
  const doc = (pathname: string, payload: unknown): Snapshot => ({
    pathname, payload: JSON.parse(JSON.stringify(payload)), generation: "fixture", revision: 1,
    operationId: "initial", updatedAt, hash: "fixture", deleted: false,
  });
  const billsPath = "subscriptions/data.json";
  const documents = new Map([
    [SPEND_BLOB_PATH, doc(SPEND_BLOB_PATH, { data: seeded, updatedAt })],
    [PLANNER_BLOB_PATH, doc(PLANNER_BLOB_PATH, { settings, updatedAt })],
    [billsPath, doc(billsPath, { data: createDefaultSubscriptionsData(), updatedAt })],
  ]);
  const receipts = new Map<string, Receipt>();
  const spend = () => spendDataFromDocument(documents.get(SPEND_BLOB_PATH)?.payload);
  const planner = () => plannerSettingsFromDocument(documents.get(PLANNER_BLOB_PATH)?.payload)!;
  const remaining = () => survivalSnapshot(spend().revenue, spend().expenses, now).remaining;
  let plannerUnavailable = false;
  let concurrentPlannerWrite = false;
  t.mock.method(globalThis, "fetch", async (target: string | URL, init?: RequestInit) => {
    const url = new URL(target);
    if (url.hostname === "api.openai.com") {
      const body = JSON.parse(init!.body as string);
      assert.equal(body.model, "gpt-6.3-astra");
      assert.equal(body.reasoning.effort, "max");
      assert.doesNotMatch(JSON.stringify(body), /PRIVATE/);
      assert.match(body.input[1].content, /"balance":49.27/);
      return Response.json({ status: "completed", output: [{ content: [
        { type: "output_text", text: JSON.stringify({ recommendation: "№1 зээлийн үлдэгдлийг эхэлж төлнө." }) },
      ] }] });
    }
    assert.equal(url.origin, "https://fixture.test");
    const path = url.searchParams.get("pathname");
    if (url.pathname === "/document") return Response.json({ snapshot: documents.get(path!) });
    if (url.pathname === "/receipt") return Response.json({
      receipt: receipts.get(`${path}:${url.searchParams.get("operationId")}`) ?? null,
    });
    assert.equal(url.pathname, "/commit");
    const commit = JSON.parse(init!.body as string) as Commit;
    const current = documents.get(commit.pathname)!;
    if (commit.pathname === PLANNER_BLOB_PATH && plannerUnavailable)
      return Response.json({}, { status: 503 });
    if (commit.pathname === PLANNER_BLOB_PATH && concurrentPlannerWrite) {
      concurrentPlannerWrite = false;
      documents.set(PLANNER_BLOB_PATH, { ...current, revision: current.revision + 1 });
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    }
    const key = `${commit.pathname}:${commit.operationId}`;
    const accepted = receipts.get(key);
    if (accepted?.requestHash === JSON.stringify(commit)) return Response.json({ snapshot: accepted.snapshot });
    if (!matches(current, commit.expected))
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    const snapshot = { ...current, revision: current.revision + 1, operationId: commit.operationId, updatedAt: commit.updatedAt,
      payload: commit.payload as Snapshot["payload"] };
    documents.set(commit.pathname, snapshot);
    receipts.set(key, { requestHash: JSON.stringify(commit), snapshot });
    return Response.json({ snapshot });
  });

  const send = (data: object) => handleFinanceAllocation(new Request("https://life.test/api/kotlin?module=finance-allocation",
    { method: "POST", body: JSON.stringify(data) }));
  const loanId = crypto.randomUUID();
  const add = { action: "save-loan", operationId: loanId,
    loan: { note: "PRIVATE LOAN NAME", amount: 100, dueDate: "2026-12-17", reminderDays: 2 } };
  const balance = remaining();
  assert.equal((await send(add)).status, 200);
  assert.equal((await send(add)).status, 200);
  const pay = { action: "pay-loan", operationId: crypto.randomUUID(), targetId: loanId,
    expense: { id: expense.id, amount: 50.73, date } };
  assert.equal((await send({ ...pay, expense: { ...pay.expense, amount: 51 } })).status, 409);
  assert.equal((await send(pay)).status, 200);
  assert.equal((await send({ ...pay, operationId: crypto.randomUUID() })).status, 200);
  assert.equal(spend().loans[0].payments?.length, 1);
  assert.equal(loanRemaining(spend().loans[0]), 49.27);
  assert.equal(spend().expenses.find(row => row.id === expense.id)?.amount, 50.73);
  assert.deepEqual(spend().bankTransactions, seeded.bankTransactions);
  assert.equal(remaining(), balance);
  assert.equal(summarizeLoans(spend().loans, now, { endDate: "2026-12-17", cash: 40 }).remainingAfterLoans, -9.27);

  const suggestion = await send({ action: "suggest-loans", operationId: crypto.randomUUID() });
  assert.equal(suggestion.status, 200);
  assert.match((await suggestion.json()).recommendation, /№1/);
  assert.equal((await send({ action: "pay-loan", operationId: crypto.randomUUID(), targetId: loanId, payment: { amount: 50, date } })).status, 409);
  const settle = { action: "pay-loan", operationId: crypto.randomUUID(), targetId: loanId, payment: { amount: 49.27, date } };
  assert.equal((await send(settle)).status, 200);
  assert.equal(loanRemaining(spend().loans[0]), 0);
  assert.equal(spend().loans[0].payments?.length, 2);
  assert.equal(remaining(), balance);

  const deposit = { action: "deposit-expense", operationId: crypto.randomUUID(), targetId: "emergency-fund",
    expense: { id: savingsExpense.id, amount: savingsExpense.amount, date } };
  plannerUnavailable = true;
  assert.equal((await send(deposit)).status, 503);
  assert.equal(planner().goals.transactions.length, 0);
  const accepted = documents.get(SPEND_BLOB_PATH)!;
  plannerUnavailable = false;
  assert.equal(await finishFinanceDeposit(accepted), true);
  assert.equal((await send(deposit)).status, 200);
  assert.equal(planner().goals.transactions.length, 1);
  assert.equal(planner().goals.transactions[0].sourceExpenseId, savingsExpense.id);
  assert.equal(remaining(), balance);

  const raced = { ...deposit, operationId: crypto.randomUUID(), targetId: "retirement",
    expense: { id: racedExpense.id, amount: racedExpense.amount, date } };
  concurrentPlannerWrite = true;
  assert.equal((await send(raced)).status, 409);
  assert.equal((await send(raced)).status, 409);
  assert.equal(spend().expenses.find(row => row.id === racedExpense.id)?.financeAllocation, undefined);
  assert.equal(remaining(), balance);
  assert.equal(planner().balance, 500);
  assert.equal((await send({ ...raced, operationId: crypto.randomUUID() })).status, 200);
  assert.equal(planner().balance, 510);
  assert.equal(planner().depositHistory[0].sourceId, racedExpense.id);
  const final = spend();
  const plan = survivalSnapshot(final.revenue, final.expenses, now, final);
  assert.equal(plan.spentThisCycle, 0);
  assert.equal(thisMonthTotal(final.expenses, now), 0);
  assert.equal(plan.usage?.savings, 110.75);
  assert.equal(plan.usage?.loanPayments, 50.73);
  assert.equal(plan.usage?.used, 161.48);
  const manualPlan = survivalSnapshot(final.revenue, final.expenses, now);
  assert.equal(manualPlan.baselineDaily, balance / manualPlan.cycleDays);
  assert.equal(remaining(), balance);
});

test("an expense can settle a different outstanding amount without rewriting earlier payments", () => {
  const date = "2026-12-12";
  const at = "2026-12-12T09:00:00Z";
  for (const amount of [40.17, 95.25, 120.14]) {
    const data = createDefaultAppData();
    const first = { id: "first", amount: 4.75, date };
    data.loans = [{ id: "loan", note: "fixture", amount: 100, createdAt: at, dueDate: date, payments: [first] }];
    const expense = { id: "debit", amount, date };
    data.expenses = [{ ...expense, category: "food", note: "", createdAt: at }];
    const request = { action: "settle-loan", operationId: crypto.randomUUID(), targetId: "loan",
      expected: at, expectedRemaining: 95.25, expense };
    const apply = (overrides: object) => applyLoanChange(data, parseFinanceChange({ ...request, ...overrides }) as LoanChange, at, date);
    assert.throws(() => apply({ expected: "stale" }));
    assert.throws(() => apply({ expectedRemaining: 100 }));
    assert.throws(() => apply({ expense: { ...expense, amount: amount + 1 } }));
    assert.throws(() => apply({ expense: null, payment: { amount, date } }));
    const next = apply({});
    assert.equal(next.loans[0].amount, Math.round((amount + first.amount) * 100) / 100);
    assert.equal(loanRemaining(next.loans[0]), 0);
    assert.deepEqual(next.loans[0].payments?.[0], first);
    assert.equal(next.loans[0].payments?.[1].expenseId, expense.id);
    assert.equal(next.expenses[0].financeAllocation?.targetId, "loan");
    assert.equal(next.expenses[0].amount, amount);
    assert.equal(applyLoanChange(next, parseFinanceChange(request) as LoanChange, at, date), next);
    assert.throws(() => applyLoanChange(next, parseFinanceChange({ ...request, operationId: crypto.randomUUID() }) as LoanChange, at, date));
  }
});
