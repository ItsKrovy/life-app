import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, format, subDays } from "date-fns";
import { matches, type Commit, type Snapshot } from "@/lib/storage-protocol";
import { nowInTimeZone } from "@/lib/timezone";
import { normalizePlannerSettings, type PlannerSettings } from "@/modules/savings/lib/defaults";
import { PLANNER_BLOB_PATH } from "@/modules/savings/lib/planner-blob";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import { createDefaultAppData, type AppData } from "../types";
import { applyNewBalance } from "./archive";
import { buildSpendView } from "./mobile-snapshot";
import { changePauseSavings, readPauseSavings } from "./pause-savings.server";
import { SPEND_BLOB_PATH } from "./paths";
import { survivalSnapshot } from "./revenue";
import { applySms } from "./sms";

test("pause holds protect the budget and reconcile actual transfers exactly once", async (t) => {
  const env = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture" };
  for (const [key, value] of Object.entries(env)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }

  const time = new Date();
  const timestamp = time.toISOString();
  const now = nowInTimeZone("Asia/Ulaanbaatar", time);
  const date = format(now, "yyyy-MM-dd");
  const spend = applyNewBalance(createDefaultAppData(), {
    amount: 2_000_000, income: 2_000_000, saveThisMonth: false,
    now: subDays(now, 2), endDate: format(addDays(now, 7), "yyyy-MM-dd"),
  });
  const savings = normalizePlannerSettings({ balance: 250_000 });
  const goal = { id: "rainy-day", name: "Rainy day", openingBalance: 0, targetAmount: null,
    priority: 5, targetDate: null, accountNumber: "private-fixture", archived: false };
  savings.goals.accounts = [goal];
  const subs = createDefaultSubscriptionsData();
  const head = (pathname: string, payload: unknown): Snapshot => ({
    pathname, payload: JSON.parse(JSON.stringify(payload)), revision: 1, generation: "fixture",
    operationId: "initial", deleted: false, updatedAt: timestamp, hash: "fixture",
  });
  const documents = new Map([
    [SPEND_BLOB_PATH, head(SPEND_BLOB_PATH, { updatedAt: timestamp, data: spend })],
    [PLANNER_BLOB_PATH, head(PLANNER_BLOB_PATH, { updatedAt: timestamp, settings: savings })],
    ["subscriptions/data.json", head("subscriptions/data.json", { data: subs })],
  ]);
  const spendState = () => (documents.get(SPEND_BLOB_PATH)!.payload as unknown as { data: AppData }).data;
  const planner = () => (documents.get(PLANNER_BLOB_PATH)!.payload as { settings: PlannerSettings }).settings;
  const remaining = (data = spendState()) => survivalSnapshot(data.revenue, data.expenses, now).remaining;
  const writes: Commit[] = [];
  let failFinish = false;

  t.mock.method(globalThis, "fetch", async (target: string | URL, init?: RequestInit) => {
    const url = new URL(target);
    assert.equal(url.origin, env.COORDINATOR_URL);
    if (url.pathname === "/document") return Response.json({ snapshot: documents.get(url.searchParams.get("pathname")!) });
    assert.equal(url.pathname, "/commit");
    const commit = JSON.parse(init!.body as string) as Commit;
    const current = documents.get(commit.pathname)!;
    const used = writes.find(({ operationId }) => operationId === commit.operationId);
    if (used && JSON.stringify(used) !== JSON.stringify(commit)) return Response.json({ error: "operation_reused" }, { status: 409 });
    if (failFinish && commit.operationId.startsWith("pause-finish-")) return Response.json({ error: "unavailable" }, { status: 503 });
    if (!matches(current, commit.expected)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    const snapshot = { ...current, revision: current.revision + 1, payload: commit.payload as Snapshot["payload"],
      updatedAt: commit.updatedAt, operationId: commit.operationId };
    documents.set(commit.pathname, snapshot);
    writes.push(commit);
    return Response.json({ snapshot });
  });

  function relay(amount: number, balance: number, after: string, seconds: number) {
    const receivedAt = new Date(Date.parse(after) + seconds * 1000);
    const text = `110*****02 has been debited with ${amount.toFixed(2)}. Date: ${date}. Remarks: own account Balance: ${balance.toFixed(2)},`;
    const result = applySms(spendState(), text, now, null, receivedAt.toISOString(), receivedAt);
    assert.ok(result.transaction, "Bank message must be parsed");
    const current = documents.get(SPEND_BLOB_PATH)!;
    documents.set(SPEND_BLOB_PATH, { ...current, revision: current.revision + 1,
      payload: JSON.parse(JSON.stringify({ updatedAt: current.updatedAt, data: result.data })) });
    return result.transaction;
  }

  const initial = await readPauseSavings();
  const before = initial.available!;
  assert.ok(before > 25_000);
  assert.deepEqual(initial.accounts.find(({ id }) => id === goal.id), { id: goal.id, name: goal.name });
  const amount = 12_000;
  const reserve = (id: string, accountId = goal.id, value = amount) =>
    changePauseSavings({ action: "reserve", id, accountId, amount: value });

  await assert.rejects(reserve(crypto.randomUUID(), goal.id, Math.floor(before) + 1), /боломжит дүн/);
  const cancelled = crypto.randomUUID();
  await reserve(cancelled);
  assert.equal((await readPauseSavings()).available, before - amount);
  assert.equal(buildSpendView(spendState(), now, subs).billAdvice?.spendableAfterBills, before - amount);
  assert.equal(spendState().expenses.length, 0);
  assert.equal(planner().goals.transactions.length, 0);
  await assert.rejects(reserve(crypto.randomUUID()), /Өмнөх дүн/);
  planner().goals.accounts[0].archived = true;
  await assert.rejects(changePauseSavings({ action: "confirm", id: cancelled }), /Идэвхтэй хадгаламж/);
  await changePauseSavings({ action: "cancel", id: cancelled });
  assert.equal((await readPauseSavings()).available, before);
  planner().goals.accounts[0].archived = false;

  const bankFirst = crypto.randomUUID();
  await reserve(bankFirst);
  const held = (await readPauseSavings()).hold!;
  const receipt = relay(amount, remaining() - amount, held.createdAt, 5);
  const bankRemaining = remaining();
  assert.equal(bankRemaining, remaining(spend) - amount);
  assert.equal((await readPauseSavings()).receipts[0]?.id, receipt.id);
  await assert.rejects(changePauseSavings({ action: "confirm", id: bankFirst }), /Банкны гүйлгээ/);
  const bankConfirm = { action: "confirm" as const, id: bankFirst, receiptId: receipt.id };
  await Promise.all([changePauseSavings(bankConfirm), changePauseSavings(bankConfirm)]);
  assert.equal(remaining(), bankRemaining);
  assert.equal(spendState().expenses.length, 1);
  assert.equal(planner().goals.transactions.length, 1);
  assert.equal((await readPauseSavings()).hold, null);

  const manual = crypto.randomUUID();
  await reserve(manual);
  const confirm = { action: "confirm" as const, id: manual };
  failFinish = true;
  await assert.rejects(changePauseSavings(confirm), /unavailable/);
  assert.equal(planner().goals.transactions.length, 2);
  assert.equal((await readPauseSavings()).hold?.status, "recording");
  assert.equal(remaining(), bankRemaining);
  failFinish = false;
  await changePauseSavings(confirm);
  await changePauseSavings(confirm);
  assert.equal(planner().goals.transactions.length, 2);
  assert.equal(remaining(), bankRemaining - amount);
  assert.equal(spendState().expenses.length, 2);
  assert.equal((await readPauseSavings()).hold, null);

  const late = relay(amount, remaining(), receipt.occurredAt, 4);
  assert.equal(remaining(), bankRemaining - amount);
  assert.equal(spendState().expenses.length, 2);
  assert.equal(spendState().expenses.find(({ id }) => id === `pause-saving-${manual}`)?.smsKey, late.id);
  assert.equal(writes.filter(({ pathname }) => pathname === PLANNER_BLOB_PATH).length, 2);
});
