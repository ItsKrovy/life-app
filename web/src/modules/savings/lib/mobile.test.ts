import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, format } from "date-fns";
import { matches, type Commit, type Snapshot } from "@/lib/storage-protocol";
import { nowInTimeZone } from "@/lib/timezone";
import { applyNewBalance } from "@/modules/spend/lib/archive";
import { buildMobileSnapshot, buildRealtimePayload } from "@/modules/spend/lib/mobile-snapshot";
import { SPEND_BLOB_PATH } from "@/modules/spend/lib/paths";
import { createDefaultAppData } from "@/modules/spend/types";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import { normalizePlannerSettings, type PlannerSettings } from "./defaults";
import { EMERGENCY_FUND_ACCOUNT_ID } from "./goals";
import { handleSavingsMobile } from "./mobile.server";
import { PLANNER_BLOB_PATH } from "./planner-blob";

test("desktop savings writes and reviewed AI plans share the synced planner", async (t) => {
  const env = {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test",
    COORDINATOR_SECRET: "fixture", OPENAI_API_KEY: "fixture-server-key",
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const now = nowInTimeZone("Asia/Ulaanbaatar");
  const date = format(now, "yyyy-MM-dd");
  const at = new Date().toISOString();
  const spend = applyNewBalance(createDefaultAppData(), {
    amount: 2_000_000, income: 2_000_000, saveThisMonth: false, now,
    receivedOn: format(addDays(now, -2), "yyyy-MM-dd"),
    endDate: format(addDays(now, 10), "yyyy-MM-dd"),
    loan: { amount: 160_000.75, dueDate: format(addDays(now, -1), "yyyy-MM-dd") },
  });
  spend.loans.push({ ...spend.loans[0], id: "later", amount: 543_210, dueDate: format(addDays(now, 90), "yyyy-MM-dd") });
  const savings = normalizePlannerSettings({ balance: 500_000 });
  const goal = {
    id: "gpu", name: "GPU", openingBalance: 100_000, targetAmount: 1_000_000,
    priority: 8, targetDate: null, accountNumber: "private-account-number", archived: false,
  };
  savings.goals.accounts = [goal, { ...goal, id: "older", name: "Older goal", archived: true }];
  const head = (pathname: string, payload: unknown): Snapshot => ({
    pathname, payload: JSON.parse(JSON.stringify(payload)), revision: 1, generation: "fixture", operationId: "initial",
    deleted: false, updatedAt: at, hash: "fixture",
  });
  const documents = new Map([
    [PLANNER_BLOB_PATH, head(PLANNER_BLOB_PATH, { updatedAt: at, settings: savings })],
    [SPEND_BLOB_PATH, head(SPEND_BLOB_PATH, { updatedAt: at, data: spend })],
    ["subscriptions/data.json", head("subscriptions/data.json", { data: createDefaultSubscriptionsData() })],
  ]);
  const writes: Commit[] = [];
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (target: string | URL, init?: RequestInit) => {
    const url = new URL(target);
    if (url.hostname === "api.openai.com") {
      const body = JSON.parse(init!.body as string);
      requests.push(JSON.stringify(body));
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({
        summary: "Set aside a small amount for each account.",
        livingCosts: 500_000, extraCommitments: 0,
        allocations: [
          { accountId: "retirement", amount: 50_000, reason: "Long term." },
          { accountId: EMERGENCY_FUND_ACCOUNT_ID, amount: 25_000, reason: "Build an emergency reserve." },
          { accountId: "gpu", amount: 10_000, reason: "Progress toward the target." },
        ],
      }) }] }] });
    }
    assert.equal(url.origin, env.COORDINATOR_URL);
    if (url.pathname === "/document") return Response.json({ snapshot: documents.get(url.searchParams.get("pathname")!) });
    assert.equal(url.pathname, "/commit");
    const commit = JSON.parse(init!.body as string) as Commit;
    assert.equal(commit.pathname, PLANNER_BLOB_PATH);
    assert.equal(commit.source, "ui");
    const previous = documents.get(commit.pathname)!;
    if (!matches(previous, commit.expected))
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    const snapshot: Snapshot = { ...previous, revision: previous.revision + 1, payload: commit.payload as Snapshot["payload"],
      updatedAt: commit.updatedAt, operationId: commit.operationId };
    documents.set(commit.pathname, snapshot);
    writes.push(commit);
    return Response.json({ snapshot });
  });
  const send = (body: object, headers?: HeadersInit) => handleSavingsMobile(new Request(
    "https://life.test/api/kotlin?module=savings", { method: "POST", headers, body: JSON.stringify(body) },
  ));
  const planner = () => (documents.get(PLANNER_BLOB_PATH)!.payload as { settings: PlannerSettings }).settings;
  const transfer = (accountId: string, amount: number) => ({
    action: "transfer", operationId: crypto.randomUUID(), accountId, amount, date, note: "Bank transfer",
  });
  const deposit = transfer(goal.id, 12_345.67);
  const withdrawal = transfer("retirement", -20_000.25);
  assert.equal((await send(deposit, { origin: "https://browser.test" })).status, 401);
  assert.equal((await send(deposit)).status, 200);
  assert.equal((await send(withdrawal)).status, 200);
  assert.equal((await send(deposit)).status, 200);
  assert.equal((await send({ ...deposit, amount: 1 })).status, 409);
  assert.equal((await send(transfer(goal.id, -200_000))).status, 400);
  assert.equal((await send(transfer("older", 1))).status, 400);
  assert.equal(planner().balance, 479_999.75);
  assert.equal(planner().depositHistory[0]!.id, withdrawal.operationId);
  assert.equal(planner().goals.transactions[0]!.amount, deposit.amount);
  assert.deepEqual(writes.map(({ operationId }) => operationId), [deposit.operationId, withdrawal.operationId]);

  const suggest = async (futureSalary?: number) => {
    const response = await send({ action: "suggest", futureSalary });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.draft;
  };
  const original = await suggest();
  assert.equal(writes.length, 2);
  assert.equal(original.recommendation.commitments, 160_000.75);
  assert.match(original.recommendation.summary, /^Зээлийн сануулга\..*Хугацаа хэтэрсэн төлбөр 160,000\.75 ₮/);
  assert.equal(original.recommendation.accounts.find(({ id }: { id: string }) => id === goal.id)?.priority, 8);
  assert.equal("priority" in original.recommendation.accounts.find(({ id }: { id: string }) => id === "retirement"), false);
  assert.doesNotMatch(requests[0]!, /private-account-number|Bank transfer|543210/);
  const save = { action: "save-plan", operationId: crypto.randomUUID(), draft: original };
  assert.equal((await send({ ...save, draft: {
    ...original, recommendation: { ...original.recommendation, summary: "Forged" },
  } })).status, 400);
  const nextDeposit = transfer(goal.id, 500);
  assert.equal((await send(nextDeposit)).status, 200);
  assert.equal((await send(save)).status, 409);
  const fresh = { ...save, operationId: crypto.randomUUID(), draft: await suggest() };
  assert.equal((await send(fresh)).status, 200);
  assert.equal((await send(fresh)).status, 200);
  assert.deepEqual(writes.map(({ operationId }) => operationId),
    [deposit.operationId, withdrawal.operationId, nextDeposit.operationId, fresh.operationId]);
  assert.equal(planner().goals.plans.length, 1);
  assert.equal(planner().goals.plans[0]!.id, spend.revenue.entries[0]!.id);
  assert.equal(planner().goals.plans[0]!.source, "ai");
  assert.equal(planner().balance, 479_999.75);

  const snapshot = buildMobileSnapshot({ spend, savings: planner(), now });
  const workspace = buildMobileSnapshot({ spend, savings: planner(), now, includeAccountNumbers: true });
  assert.equal(workspace.savings?.goals?.accounts.find(row => row.id === goal.id)?.accountNumber, goal.accountNumber);
  assert.equal(workspace.savings?.goals?.archivedAccounts[0]?.accountNumber, goal.accountNumber);
  assert.doesNotMatch(JSON.stringify(snapshot), /private-account-number/);
  assert.doesNotMatch(JSON.stringify(buildRealtimePayload(workspace)), /private-account-number/);
  assert.equal(snapshot.savings?.goals?.currentPlan?.summary, fresh.draft.recommendation.summary);
  assert.equal(snapshot.savings?.goals?.accounts.find(({ id }) => id === goal.id)?.balance, 112_845.67);
  assert.equal(snapshot.savings?.goals?.archivedAccounts[0]?.id, "older");
  assert.equal("goals" in buildRealtimePayload(snapshot).savings!, false);

  assert.equal((await send({ action: "suggest", futureSalary: 0 })).status, 400);
  const future = await suggest(3_650_000.75);
  assert.equal(future.futureSalary, 3_650_000.75);
  assert.equal(future.recommendation.availableCash, 3_650_000.75);
  assert.equal(future.recommendation.commitments, 0);
  assert.doesNotMatch(future.recommendation.summary, /Зээлийн сануулга/);
  assert.doesNotMatch(requests.at(-1)!, /unpaidLoans|loanCommitments|160000\.75|543210/);
  assert.match(future.recommendation.cycleId, /^future-/);
  assert.notEqual(future.recommendation.startDate, fresh.draft.recommendation.startDate);
  assert.equal((await send({ action: "validate-future-plan", draft: future })).status, 200);
  assert.equal((await send({ action: "validate-future-plan", draft: { ...future, futureSalary: 3_900_000 } })).status, 400);
  assert.equal((await send({ action: "save-plan", operationId: crypto.randomUUID(), draft: future })).status, 400);
  assert.equal(writes.length, 4);
  assert.equal((await send(transfer(goal.id, 750))).status, 200);
  assert.equal((await send({ action: "validate-future-plan", draft: future })).status, 409);
  assert.equal(writes.length, 5);

  const reserveDeposit = transfer(EMERGENCY_FUND_ACCOUNT_ID, 100_000);
  const reserveWithdrawal = transfer(EMERGENCY_FUND_ACCOUNT_ID, -25_500);
  assert.equal((await send(reserveDeposit)).status, 200);
  assert.equal((await send(reserveDeposit)).status, 200);
  assert.equal((await send(reserveWithdrawal)).status, 200);
  assert.equal((await send(transfer(EMERGENCY_FUND_ACCOUNT_ID, -80_000))).status, 400);
  assert.deepEqual(writes.slice(5).map(({ operationId }) => operationId), [reserveDeposit.operationId, reserveWithdrawal.operationId]);
  const reserveSnapshot = buildMobileSnapshot({ spend, savings: planner(), now }).savings;
  assert.equal(reserveSnapshot?.goals?.accounts.find(({ id }) => id === EMERGENCY_FUND_ACCOUNT_ID)?.balance, 74_500);
  assert.equal(reserveSnapshot?.balance, 479_999.75);
});
