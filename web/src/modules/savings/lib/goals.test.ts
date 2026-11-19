import assert from "node:assert/strict";
import { test } from "node:test";
import { applyNewBalance } from "@/modules/spend/lib/archive";
import { createDefaultAppData } from "@/modules/spend/types";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import {
  buildMobileSnapshot,
  buildRealtimePayload,
} from "@/modules/spend/lib/mobile-snapshot";
import { savingsCycle, savingsPlanAccounts, savingsRecommendationInput } from "./cycle-plan";
import { normalizePlannerSettings } from "./defaults";
import {
  createSavingsGoals,
  recordSavingsTransaction,
  savingsAccountBalance,
  savingsPlanBudget,
  type SavingsAccount,
  type SavingsPlanRequest,
} from "./goals";
import { mergePlannerSettings } from "./merge";
import { recommendSavings } from "./recommendation";

const account: SavingsAccount = {
  id: "gpu",
  name: "GPU",
  priority: "medium",
  openingBalance: 100_000,
  targetAmount: 900_000,
  targetDate: null,
  accountNumber: "private-bank-number",
  archived: false,
};
const date = "2026-11-05";
const now = new Date(2026, 10, 5, 12);

function cycle() {
  const original = createDefaultAppData();
  original.revenue.paydayKeep = 50_000;
  return applyNewBalance(original, {
    amount: 2_000_000,
    income: 1_600_000,
    endDate: "2026-11-30",
    saveThisMonth: false,
    loan: { dueDate: "2026-11-15", amount: 200_000 },
    now,
  });
}

function planInput(): SavingsPlanRequest {
  const live = savingsCycle(cycle(), createDefaultSubscriptionsData(), now)!;
  const settings = normalizePlannerSettings({});
  settings.goals.accounts = [account];
  assert.equal(live.availableCash, 2_000_000);
  assert.equal(live.commitments, 200_000);
  assert.equal(live.paydayKeep, 50_000);
  return {
    cycleId: live.id,
    startDate: live.startDate,
    endDate: live.endDate,
    income: live.income!,
    availableCash: live.availableCash,
    commitments: live.commitments,
    buffer: live.paydayKeep,
    livingCosts: 1_000_000,
    accounts: savingsPlanAccounts(settings, false),
  };
}

test("use the smaller of current cash and take-home pay, then protect obligations and buffer", () => {
  const input = planInput();
  assert.equal(savingsPlanBudget(input), 350_000);
  assert.equal(
    savingsPlanBudget({ ...input, availableCash: 1_300_000 }),
    50_000,
  );
  assert.equal(savingsPlanBudget({ ...input, availableCash: 1_200_000 }), 0);
});

test("request only planning aggregates from the existing AI service and reject unsafe allocations", async () => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "fixture";
  const plan = { ...planInput(), livingCosts: 0 };
  const input = {
    ...savingsRecommendationInput(normalizePlannerSettings({}), cycle(), createDefaultSubscriptionsData(), now),
    plan,
  };
  const response =
    (amount: number, accountId = account.id, livingCosts = 1_000_000): typeof fetch =>
    async (_url, init) => {
      const request = JSON.parse(init?.body as string);
      assert.equal(request.model, "gpt-6.2-sol");
      assert.equal(request.reasoning.effort, "xhigh");
      assert.equal(request.store, false);
      assert.equal(request.text.format.strict, true);
      assert.deepEqual(request.input.map((message: { role: string }) => message.role), ["developer", "user"]);
      assert.equal(JSON.parse(request.input[1].content).cashAfterFixedCosts, 1_350_000);
      assert.doesNotMatch(request.input[1].content, /private-bank-number|accountNumber/);
      return Response.json({
        status: "completed",
        output: [
          {
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  summary: "Focus on your GPU this cycle.",
                  livingCosts,
                  extraCommitments: 0,
                  allocations: [
                    { accountId, amount, reason: "Your next purchase." },
                  ],
                }),
              },
            ],
          },
        ],
      });
    };
  try {
    assert.equal(
      (
        await recommendSavings(
          input,
          "English",
          response(300_000),
        )
      ).allocations[0].amount,
      300_000,
    );
    await assert.rejects(
      recommendSavings(input, "English", response(350_000.01)),
      /exceeds/,
    );
    await assert.rejects(
      recommendSavings(
        input,
        "English",
        response(100, "unknown"),
      ),
      /invalid account/,
    );
    await assert.rejects(
      recommendSavings(input, "English", response(100.123)),
      /invalid account/,
    );
    await assert.rejects(
      recommendSavings(
        { ...input, plan: { ...plan, accounts: [{ ...plan.accounts[0], remaining: 50 }] } },
        "English",
        response(100),
      ),
      /invalid account/,
    );
    await assert.rejects(
      recommendSavings(input, "English", response(100, account.id, 0)),
      /remaining costs/,
    );
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  }
});

test("fill the plan from saved finance records and use only the entered salary for future cash", () => {
  const spend = cycle();
  delete spend.revenue.entries[0].income;
  spend.expenses.push({
    id: "lunch", amount: 25_000, category: "food", note: "private spending detail",
    date, createdAt: now.toISOString(),
  });
  const bills = createDefaultSubscriptionsData();
  bills.bills.push({
    id: "phone", name: "Phone", amount: 30_000, category: "Internet & phone",
    frequency: "monthly", nextDue: "2026-11-15", anchorDay: 15,
    paused: false, autopay: false, notes: "private bill detail",
  });
  const settings = normalizePlannerSettings({});
  settings.goals.accounts = [account, { ...account, id: "archived", archived: true }];
  const current = savingsRecommendationInput(settings, spend, bills, now);
  assert.equal(current.plan.income, null);
  assert.equal(current.plan.availableCash, 1_975_000);
  assert.equal(current.plan.commitments, 230_000);
  assert.equal(savingsPlanBudget(current.plan), 1_695_000);
  assert.deepEqual(current.plan.accounts.map(({ id }) => id), ["retirement", "gpu"]);
  assert.deepEqual(current.finances.recentSpending.byCategory, [{ category: "Food & Drink", amount: 25_000 }]);
  assert.equal(current.finances.unpaidBills[0].amountMnt, 30_000);
  assert.doesNotMatch(JSON.stringify(current), /private/);

  const future = savingsRecommendationInput(settings, spend, bills, now, 3_800_000);
  assert.equal(future.finances.scenario, "future salary");
  assert.equal(future.plan.startDate, "2026-11-23");
  assert.equal(future.plan.endDate, "2026-12-21");
  assert.equal(future.plan.income, 3_800_000);
  assert.equal(future.plan.availableCash, 3_800_000);
  assert.equal(future.plan.commitments, 260_000);
  assert.equal(spend.revenue.entries[0].amount, 2_000_000);
  assert.deepEqual(settings.goals.plans, []);
});

test("an older retirement planner loads, and concurrent account edits and transactions survive sync", () => {
  const base = normalizePlannerSettings({ balance: 42_000 });
  assert.equal(base.balance, 42_000);
  assert.deepEqual(base.goals, createSavingsGoals());
  base.goals.accounts = [account];
  const goalEdit = {
    ...base.goals,
    accounts: [{ ...account, name: "Graphics card" }],
  };
  const deposit = {
    id: "a",
    accountId: account.id,
    amount: 20_000,
    date,
    note: "",
  };
  const local = { ...base, goals: recordSavingsTransaction(goalEdit, deposit) };
  const remote = {
    ...base,
    goals: recordSavingsTransaction(
      { ...base.goals, accounts: [{ ...account, priority: "high" }] },
      { ...deposit, id: "b" },
    ),
  };
  const merged = mergePlannerSettings({
    base,
    local,
    remote,
    localUpdatedAt: null,
    remoteUpdatedAt: null,
  });
  const result = merged.goals.accounts[0];
  assert.equal(result.name, "Graphics card");
  assert.equal(result.priority, "high");
  assert.equal(
    savingsAccountBalance(result, merged.goals.transactions),
    140_000,
  );
  assert.equal(recordSavingsTransaction(merged.goals, deposit), merged.goals);
  assert.throws(
    () =>
      recordSavingsTransaction(merged.goals, {
        ...deposit,
        id: "c",
        amount: -140_001,
      }),
    /withdraw more/,
  );
});

test("Android gets the current plan in full snapshots and compact expense events omit it", () => {
  const spend = cycle();
  const savings = normalizePlannerSettings({});
  savings.goals.accounts = [account];
  savings.goals.plans = [
    {
      ...planInput(),
      cycleId: spend.revenue.entries[0].id,
      id: spend.revenue.entries[0].id,
      createdAt: now.toISOString(),
      source: "manual",
      summary: "Prioritize the GPU.",
      allocations: [
        { accountId: account.id, amount: 100_000, reason: "Next purchase." },
      ],
    },
  ];
  const snapshot = buildMobileSnapshot({ spend, savings, now });
  assert.equal(
    snapshot.savings?.goals?.currentPlan?.allocations[0].name,
    "GPU",
  );
  assert.equal(
    snapshot.savings?.goals?.accounts[0].balance,
    account.openingBalance,
  );
  assert.doesNotMatch(
    JSON.stringify(snapshot.savings?.goals),
    /private-bank-number/,
  );
  assert.equal("goals" in buildRealtimePayload(snapshot).savings!, false);
  const next = applyNewBalance(spend, {
    amount: 2_000_000,
    endDate: "2026-11-30",
    saveThisMonth: false,
    now,
  });
  assert.equal(
    buildMobileSnapshot({ spend: next, savings, now }).savings?.goals
      ?.currentPlan,
    null,
  );
});
