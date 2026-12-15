import assert from "node:assert/strict";
import { test } from "node:test";
import { applyNewBalance } from "@/modules/spend/lib/archive";
import { createDefaultAppData } from "@/modules/spend/types";
import { createDefaultSubscriptionsData } from "@/modules/subscriptions/lib/types";
import {
  buildMobileSnapshot,
  buildRealtimePayload,
} from "@/modules/spend/lib/mobile-snapshot";
import { projectSavings, retirementProjectionInput } from "./calc";
import { savingsCycle, savingsPlanAccounts, savingsRecommendationInput } from "./cycle-plan";
import { normalizePlannerSettings } from "./defaults";
import {
  EMERGENCY_FUND_ACCOUNT_ID,
  RETIREMENT_ACCOUNT_ID,
  createSavingsGoals,
  deleteSavingsAccount,
  emergencyFundAccount,
  mergeSavingsGoals,
  normalizeSavingsGoals,
  recordSavingsTransaction,
  savingsAccountBalance,
  savingsPlanBudget,
  savingsPlanRetirementDeadline,
  validatePlanRequest,
  type SavingsAccount,
  type SavingsPlanRequest,
} from "./goals";
import { mergePlannerSettings } from "./merge";
import { recommendSavings, savingsRecommendationRequest } from "./recommendation";

const account: SavingsAccount = {
  id: "gpu",
  name: "GPU",
  priority: 5,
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

test("goal deletion wins over stale edits and transfers with or without a common base", () => {
  const other = { ...account, id: "other" };
  const base = { ...createSavingsGoals(), accounts: [emergencyFundAccount(createSavingsGoals()), { ...account, archived: true }, other] };
  const transfer = { id: "new-transfer", accountId: account.id, amount: 100, date, note: "" };
  const local = deleteSavingsAccount({ ...base, transactions: [{ ...transfer, id: "existing" }] }, account.id);
  const remote = {
    ...base,
    accounts: base.accounts.map((row) => row.id === account.id ? { ...account, name: "Renamed" } : row),
    transactions: [transfer, { ...transfer, id: "other-transfer", accountId: other.id }],
  };

  for (const ancestor of [base, null]) {
    const merged = mergeSavingsGoals({
      base: ancestor, local, remote, localUpdatedAt: null, remoteUpdatedAt: now.toISOString(),
    });
    assert.deepEqual(merged.accounts.map(({ id }) => id), [EMERGENCY_FUND_ACCOUNT_ID, other.id]);
    assert.deepEqual(merged.transactions.map(({ id }) => id), ["other-transfer"]);
    assert.deepEqual(merged.deletedAccountIds, [account.id]);
  }
  assert.equal(deleteSavingsAccount(local, account.id), local);
  assert.equal(deleteSavingsAccount(base, EMERGENCY_FUND_ACCOUNT_ID), base);
  assert.equal(deleteSavingsAccount(base, RETIREMENT_ACCOUNT_ID), base);
  const normalized = normalizeSavingsGoals({
    ...remote, deletedAccountIds: [account.id, EMERGENCY_FUND_ACCOUNT_ID, RETIREMENT_ACCOUNT_ID],
  });
  assert.deepEqual(normalized.accounts.map(({ id }) => id), [EMERGENCY_FUND_ACCOUNT_ID, other.id]);
  assert.deepEqual(normalized.transactions.map(({ id }) => id), ["other-transfer"]);
  assert.deepEqual(normalized.deletedAccountIds, [account.id]);
});

test("legacy priority labels migrate in both savings goals and saved plans", () => {
  const accounts = ["low", "medium", "high", 7].map((priority, index) => ({
    ...account, id: `goal-${index}`, priority,
  }));
  const plan = {
    ...planInput(),
    id: "saved-plan",
    createdAt: now.toISOString(),
    source: "ai",
    summary: "Keep saving.",
    accounts: [
      { id: "retirement", name: "Retirement", balance: 42_000, remaining: null, targetDate: null, priority: "medium" },
      ...accounts.map(({ id, name, priority }) => ({ id, name, priority, balance: 100_000, remaining: 800_000, targetDate: null })),
    ],
  };
  const allocations = plan.accounts.map(({ id }) => ({ accountId: id, amount: 5_000, reason: "Build savings." }));
  const { goals } = normalizePlannerSettings({ goals: { accounts, plans: [{ ...plan, allocations }] } });

  assert.deepEqual(goals.accounts.slice(1).map(({ priority }) => priority), [1, 5, 10, 7]);
  const [saved] = goals.plans;
  assert.equal(saved.id, plan.id);
  assert.deepEqual(saved.allocations, allocations);
  assert.equal("priority" in saved.accounts[0], false);
  assert.deepEqual(saved.accounts.slice(1).map(({ priority }) => priority), [1, 5, 10, 7]);
});

test("the built-in emergency fund survives legacy loads and merges settings with transfers", () => {
  const base = normalizePlannerSettings({ balance: 500_000, goals: { accounts: [account] } });
  const emergency = emergencyFundAccount(base.goals);
  assert.equal(emergency.id, EMERGENCY_FUND_ACCOUNT_ID);
  assert.equal(savingsAccountBalance(emergency, base.goals.transactions), 0);

  const local = normalizePlannerSettings({
    ...base,
    goals: { ...base.goals, accounts: [{ ...emergency, targetAmount: 100_000, archived: true, targetDate: date }, account] },
  });
  const remote = {
    ...base,
    goals: recordSavingsTransaction(base.goals, { id: "reserve-deposit", accountId: emergency.id, amount: 30_000, date, note: "" }),
  };
  const merged = mergePlannerSettings({
    base, local, remote, localUpdatedAt: "2026-11-05T09:00:00Z", remoteUpdatedAt: "2026-11-05T10:00:00Z",
  });
  const plan = savingsRecommendationInput(merged, cycle(), createDefaultSubscriptionsData(), now).plan;
  assert.deepEqual(plan.accounts.find(({ id }) => id === emergency.id), {
    id: emergency.id, name: emergency.name, balance: 30_000, remaining: 70_000, priority: 5, targetDate: null,
  });
  assert.equal(merged.balance, 500_000);
  assert.equal(buildMobileSnapshot({ spend: cycle(), savings: merged, now }).savings?.goals?.accounts
    .find(({ id }) => id === emergency.id)?.balance, 30_000);
});

test("plan priorities require whole numbers within the rating scale", () => {
  const plan = planInput();
  for (const priority of [0, 11, 4.5, "8", null]) {
    assert.throws(() => validatePlanRequest({
      ...plan, accounts: [{ ...plan.accounts[0], priority }],
    }), /1–10/);
  }
});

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
      assert.equal(request.model, "gpt-6.3-astra");
      assert.equal(request.reasoning.effort, "max");
      assert.equal(request.store, false);
      assert.equal(request.text.format.strict, true);
      assert.deepEqual(request.input.map((message: { role: string }) => message.role), ["developer", "user"]);
      const context = JSON.parse(request.input[1].content);
      assert.equal(context.cashAfterFixedCosts, 1_350_000);
      assert.equal(context.finances.loanCommitments, 200_000);
      assert.deepEqual(context.finances.unpaidLoans, [{ amount: 200_000, dueDate: "2026-11-15" }]);
      assert.equal(context.accounts[0].priority, 5);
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
    const recommendation = await recommendSavings(input, "English", response(300_000));
    assert.equal(recommendation.allocations[0].amount, 300_000);
    assert.match(recommendation.summary, /^Зээлийн сануулга\..*200,000 ₮ \(2026-11-15\)/);
    assert.match(recommendation.summary, /\n\nFocus on your GPU this cycle\.$/);
    await assert.rejects(
      recommendSavings(input, "English", response(350_000.01)),
      /хэтэрсэн/,
    );
    await assert.rejects(
      recommendSavings(
        input,
        "English",
        response(100, "unknown"),
      ),
      /хүчин төгөлдөр бус дансны/,
    );
    await assert.rejects(
      recommendSavings(input, "English", response(100.123)),
      /хүчин төгөлдөр бус дансны/,
    );
    await assert.rejects(
      recommendSavings(
        { ...input, plan: { ...plan, accounts: [{ ...plan.accounts[0], remaining: 50 }] } },
        "English",
        response(100),
      ),
      /хүчин төгөлдөр бус дансны/,
    );
    await assert.rejects(
      recommendSavings(input, "English", response(100, account.id, 0)),
      /үлдсэн зардл/,
    );
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  }
});

test("fill the plan from saved finance records and use only the entered salary for future cash", () => {
  const spend = cycle();
  spend.loans[0].note = "private loan detail";
  spend.loans.push(
    { ...spend.loans[0], id: "paid-loan", amount: 75_000, dueDate: "2026-11-04", paidAt: now.toISOString() },
    { ...spend.loans[0], id: "later-loan", amount: 90_000, dueDate: "2026-12-15" },
  );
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
  settings.monthlyContribution = 100_000;
  const current = savingsRecommendationInput(settings, spend, bills, now);
  assert.equal(current.plan.income, null);
  assert.equal(current.plan.availableCash, 1_975_000);
  assert.equal(current.plan.commitments, 230_000);
  assert.equal(current.finances.loanCommitments, 200_000);
  assert.equal(savingsPlanBudget(current.plan), 1_695_000);
  assert.deepEqual(current.plan.accounts.map(({ id }) => id), ["retirement", "gpu"]);
  assert.deepEqual(current.finances.recentSpending.byCategory, [{ category: "Хоол, ундаа", amount: 25_000 }]);
  assert.equal(current.finances.unpaidBills[0].amountMnt, 30_000);
  assert.doesNotMatch(JSON.stringify(current), /private/);

  const future = savingsRecommendationInput(settings, spend, bills, now, 3_800_000);
  assert.equal(future.finances.scenario, "future salary");
  assert.equal(future.plan.startDate, "2026-11-23");
  assert.equal(future.plan.endDate, "2026-12-21");
  assert.equal(future.plan.income, 3_800_000);
  assert.equal(future.plan.availableCash, 3_800_000);
  assert.equal(future.plan.commitments, 150_000);
  assert.equal(future.finances.loanCommitments, 90_000);
  for (const input of [current, future]) {
    const prompt = savingsRecommendationRequest(input, "English");
    const context = JSON.parse(prompt.input[1].content);
    assert.deepEqual(context.finances.unpaidLoans, input === current
      ? [{ amount: 200_000, dueDate: "2026-11-15" }]
      : [{ amount: 90_000, dueDate: "2026-12-15" }]);
    assert.equal(context.finances.loanCommitments, input.finances.loanCommitments);
    assert.equal(context.commitments, input.plan.commitments);
    assert.equal(context.accounts[0].targetDate, "2058-11-23");
    assert.equal("priority" in context.accounts[0], false);
    assert.deepEqual(context.retirementDeadline, {
      age: 60,
      targetDate: "2058-11-23",
      timeRemaining: "32 жил 18 хоног үлдсэн",
    });
    const transferDate: string = input === current ? date : future.plan.startDate;
    const projectionInput = retirementProjectionInput(settings, date);
    const baseline = projectSavings(projectionInput).finalBalance;
    const referenceAmount = savingsPlanBudget(input.plan);
    const withTransfer = projectSavings({
      ...projectionInput,
      oneTimeDeposits: [{ date: transferDate, amount: referenceAmount }],
    }).finalBalance;
    assert.deepEqual(context.retirementProjection, {
      transferDate,
      balanceWithoutTransfer: baseline,
      referenceAmount,
      balanceWithReferenceTransfer: withTransfer,
      extraBalancePerMntTransferred: (withTransfer - baseline) / referenceAmount,
    });
    assert.ok(withTransfer - baseline > referenceAmount);
    assert.doesNotMatch(prompt.input[1].content, /1998-11-23|annualRate|monthlyRate|taxRate/);
  }
  assert.equal(spend.revenue.entries[0].amount, 2_000_000);
  assert.deepEqual(settings.goals.plans, []);
});

test("only unpaid balances due within the inclusive savings window reach the AI", () => {
  const spend = cycle();
  const loan = spend.loans[0];
  spend.loans = [
    { ...loan, id: "later", dueDate: "2026-12-01", amount: 765_432 },
    { ...loan, id: "end", dueDate: "2026-11-30", amount: 500 },
    { ...loan, id: "paid", paidAt: now.toISOString() },
    { ...loan, id: "start", dueDate: date, payments: [{ id: "p", amount: 10.25, date }] },
    { ...loan, id: "earlier", dueDate: "2026-11-04", amount: 123_456 },
  ];
  const input = savingsRecommendationInput(normalizePlannerSettings({}), spend, createDefaultSubscriptionsData(), now);
  assert.deepEqual(input.finances.unpaidLoans, [
    { amount: 199_989.75, dueDate: date },
    { amount: 500, dueDate: "2026-11-30" },
  ]);
  assert.equal(input.plan.commitments, 200_489.75);
  assert.equal(input.finances.loanCommitments, 200_489.75);

  // Old browser tabs send earlier debt in the subtotal and all loans in the list.
  input.finances.unpaidLoans = [spend.loans[0], spend.loans[4]];
  input.finances.loanCommitments = input.plan.commitments = 123_456;
  const prompt = savingsRecommendationRequest(input, "English");
  const context = JSON.parse(prompt.input[1].content);
  assert.equal(context.commitments, 0);
  assert.equal(context.retirementProjection, null);
  assert.doesNotMatch(JSON.stringify(prompt.input), /loan|123456|765432|2026-12-01|2026-11-04/i);
});

test("omit the future projection when the planned transfer falls after retirement", () => {
  const settings = normalizePlannerSettings({ birthday: "1966-11-10" });
  const spend = cycle();
  const bills = createDefaultSubscriptionsData();
  assert.ok(savingsRecommendationInput(settings, spend, bills, now).retirementProjection);
  assert.equal(savingsRecommendationInput(settings, spend, bills, now, 3_800_000).retirementProjection, null);
});

test("age 60 remains the deadline for older settings and handles missing or elapsed birthdays", () => {
  const settings = normalizePlannerSettings({ birthday: "2040-02-29", targetRetirementAge: 55 });
  assert.equal(settings.targetRetirementAge, 60);
  const accounts = savingsPlanAccounts(settings, true);
  assert.equal(accounts[0].targetDate, "2100-02-28");
  assert.equal(savingsPlanRetirementDeadline({ accounts, asOfDate: "2100-02-28" })?.timeRemaining, "Өнөөдөр");
  assert.equal(savingsPlanRetirementDeadline({ accounts, asOfDate: "2100-03-01" })?.timeRemaining, "Зорилтот хугацаа өнгөрсөн");
  assert.equal(savingsPlanRetirementDeadline({
    accounts: savingsPlanAccounts({ ...settings, birthday: "" }, true),
    asOfDate: date,
  }), null);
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
      { ...base.goals, accounts: [{ ...account, priority: 8 }] },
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
  assert.equal(result.priority, 8);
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
    /үлдэгдлээс илүү/,
  );
});

test("Android gets the current plan in full snapshots and compact expense events omit it", () => {
  const spend = cycle();
  const savings = normalizePlannerSettings({});
  savings.goals.accounts = [account];
  const { plan } = savingsRecommendationInput(savings, spend, createDefaultSubscriptionsData(), now);
  savings.goals.plans = [
    {
      ...plan,
      livingCosts: 1_000_000,
      id: spend.revenue.entries[0].id,
      createdAt: now.toISOString(),
      source: "ai",
      summary: "Prioritize the GPU.",
      retirementImpact: { balanceWithoutTransfer: 82_000_000, balanceWithTransfer: 89_000_000 },
      allocations: [
        { accountId: account.id, amount: 100_000, reason: "Next purchase." },
        { accountId: "retirement", amount: 200_000, reason: "Long-term savings." },
      ],
    },
  ];
  const snapshot = buildMobileSnapshot({ spend, savings, now });
  assert.deepEqual(snapshot.savings?.goals?.retirementDeadline, {
    age: 60,
    targetDate: "2058-11-23",
  });
  assert.deepEqual(snapshot.savings?.goals?.currentPlan?.retirementDeadline, {
    age: 60,
    targetDate: "2058-11-23",
    timeRemaining: "32 жил 18 хоног үлдсэн",
  });
  assert.deepEqual(snapshot.savings?.goals?.currentPlan?.retirementImpact, savings.goals.plans[0].retirementImpact);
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
