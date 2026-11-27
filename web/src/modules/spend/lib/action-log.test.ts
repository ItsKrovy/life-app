/**
 * Run: npx tsx src/modules/spend/lib/action-log.test.ts
 */
import { format, startOfDay } from "date-fns";
import { createDefaultAppData, type AppData, type Expense } from "../types";
import { addExpense } from "./apply-expense";
import { applyNewBalance } from "./archive";
import {
  cronActionLog,
  diffActionLogs,
  groupActionLogs,
  mergeActionLogDoc,
  normalizeActionLogDoc,
  smsActionLog,
  unionActionLogDocs,
  type ActionLogDoc,
  type ActionLogEntry,
} from "./action-log";
import { resetSpendWindow } from "./reset-window";

const now = new Date("2026-08-19T12:00:00.000Z");
const today = format(startOfDay(now), "yyyy-MM-dd");

function expense(
  partial: Partial<Expense> & Pick<Expense, "id" | "amount">,
): Expense {
  return {
    category: "food",
    note: "lunch",
    date: "2026-08-10",
    createdAt: "2026-08-10T12:00:00.000Z",
    ...partial,
  };
}

function baseCycle(): AppData {
  return {
    ...createDefaultAppData(),
    expenses: [expense({ id: "e1", amount: 20_000, taxedAmount: 20_000 })],
    revenue: {
      payday: 22,
      entries: [
        {
          id: "rev-old",
          amount: 2_000_000,
          receivedOn: "2026-08-01",
          createdAt: "2026-08-01T12:00:00.000Z",
        },
      ],
      endDate: "2026-08-22",
      spendFrom: "2026-08-01",
      setupMode: "balance",
    },
    selfTax: { accrued: 2_000, rate: 10 },
    budget: { dailyLimit: 50_000, updatedAt: "2026-08-01T00:00:00.000Z" },
  };
}

const checks: Array<[string, boolean]> = [];

function typesOf(data: AppData, next: AppData): string[] {
  return diffActionLogs(data, next, {
    source: "ui",
    at: "2026-08-19T12:00:00.000Z",
  }).map((row) => row.type);
}

{
  const prev = createDefaultAppData();
  const added = addExpense(prev, {
    amount: 12_000,
    category: "food",
    note: "buuz",
    date: today,
    id: "exp-1",
  });
  const logs = diffActionLogs(prev, added.data, {
    source: "ui",
    at: "2026-08-19T12:00:00.000Z",
  });
  checks.push([
    "expense add logs expense_added",
    logs.length === 1 && logs[0]!.type === "expense_added",
  ]);
  checks.push([
    "expense add keeps amount without self-tax",
    logs[0]!.amounts?.amount === 12_000 && logs[0]!.amounts?.selfTax === undefined,
  ]);
  checks.push(["expense add is not deletable-id-stable", logs[0]!.id === "expense-added:exp-1"]);
}

{
  const prev = baseCycle();
  const next = {
    ...prev,
    expenses: prev.expenses.filter((e) => e.id !== "e1"),
    selfTax: { accrued: 0, rate: 10 },
  };
  const logs = diffActionLogs(prev, next, {
    source: "ui",
    at: "2026-08-19T12:00:00.000Z",
  });
  checks.push([
    "expense delete logs expense_deleted",
    logs.some((row) => row.type === "expense_deleted" && row.id === "expense-deleted:e1"),
  ]);
}

{
  const prev = baseCycle();
  const paid: Expense = {
    id: "tax-1",
    amount: 2_000,
    category: "self_tax",
    kind: "self_tax",
    note: "Self-tax paid to savings",
    date: today,
    createdAt: now.toISOString(),
  };
  const next: AppData = {
    ...prev,
    expenses: [paid, ...prev.expenses],
    selfTax: { accrued: 0, rate: 10 },
  };
  const logs = diffActionLogs(prev, next, {
    source: "ui",
    at: now.toISOString(),
  });
  checks.push([
    "self-tax pay logs self_tax_paid not cleared",
    logs.some((row) => row.type === "self_tax_paid") &&
      !logs.some((row) => row.type === "self_tax_cleared"),
  ]);
}

{
  const prev = baseCycle();
  const next: AppData = { ...prev, selfTax: { accrued: 0, rate: 10 } };
  checks.push([
    "retired self-tax metadata does not log a clearing action",
    !typesOf(prev, next).includes("self_tax_cleared"),
  ]);
}

{
  const prev = baseCycle();
  const next = applyNewBalance(prev, {
    amount: 3_000_000,
    endDate: "2026-09-22",
    receivedOn: today,
    saveThisMonth: true,
    now,
  });
  const logs = diffActionLogs(prev, next, {
    source: "ui",
    at: now.toISOString(),
  });
  const types = logs.map((row) => row.type);
  checks.push(["new cycle logs cycle_ended", types.includes("cycle_ended")]);
  checks.push(["new cycle logs cycle_started", types.includes("cycle_started")]);
  checks.push([
    "new cycle does not log archived expenses as deleted",
    !types.includes("expense_deleted"),
  ]);
  const started = logs.find((row) => row.type === "cycle_started");
  const ended = logs.find((row) => row.type === "cycle_ended");
  checks.push([
    "cycle started has balance amount",
    (started?.amounts?.balance ?? 0) === 3_000_000,
  ]);
  checks.push([
    "cycle ended has prior spend amount",
    (ended?.amounts?.spent ?? 0) === 20_000,
  ]);
  checks.push([
    "cycle started and ended keep distinct cycle ids",
    Boolean(started?.cycleId) &&
      Boolean(ended?.cycleId) &&
      started!.cycleId !== ended!.cycleId,
  ]);
  checks.push(["new cycle logs savings transfer", types.includes("savings_added")]);
  checks.push(["new cycle does not log self-tax paid", !types.includes("self_tax_paid")]);
}

{
  const prev = applyNewBalance(createDefaultAppData(), {
    amount: 2_000_000,
    endDate: "2026-09-22",
    receivedOn: today,
    saveThisMonth: false,
    now,
  });
  const next = resetSpendWindow(prev, { paydayKeep: 100_000, now });
  const types = typesOf(prev, next);
  checks.push(["window reset logs cycle_window_reset", types.includes("cycle_window_reset")]);
  checks.push([
    "window reset does not look like a new cycle",
    !types.includes("cycle_started") && !types.includes("cycle_ended"),
  ]);
}

{
  const prev = baseCycle();
  const next = createDefaultAppData();
  const logs = diffActionLogs(prev, next, {
    source: "ui",
    at: now.toISOString(),
  });
  checks.push([
    "clear all is a single data_cleared event",
    logs.length === 1 && logs[0]!.type === "data_cleared",
  ]);
}

{
  const a: ActionLogEntry = {
    id: "expense-added:e1",
    at: "2026-08-01T00:00:00.000Z",
    type: "expense_added",
    source: "ui",
    cycleId: "rev-old",
    title: "Expense added",
  };
  const b: ActionLogEntry = {
    id: "cycle-started:rev-new",
    at: "2026-08-19T00:00:00.000Z",
    type: "cycle_started",
    source: "ui",
    cycleId: "rev-new",
    title: "Cycle started",
  };
  const local: ActionLogDoc = {
    version: 1,
    updatedAt: "2026-08-19T00:00:00.000Z",
    entries: [a],
  };
  const remote: ActionLogDoc = {
    version: 1,
    updatedAt: "2026-08-19T01:00:00.000Z",
    entries: [b],
  };
  const merged = unionActionLogDocs(local, remote);
  checks.push(["union keeps both sides", merged.entries.length === 2]);
  const dropped = mergeActionLogDoc({
    base: local,
    local: { ...local, entries: [] },
    remote,
    localUpdatedAt: local.updatedAt,
    remoteUpdatedAt: remote.updatedAt,
  });
  checks.push([
    "merge never drops a log even if one side cleared",
    dropped.entries.some((e) => e.id === a.id) &&
      dropped.entries.some((e) => e.id === b.id),
  ]);
}

{
  const started: ActionLogEntry = {
    id: "cycle-started:rev-1",
    at: "2026-08-01T00:00:00.000Z",
    type: "cycle_started",
    source: "ui",
    cycleId: "rev-1",
    title: "Cycle started",
    amounts: { balance: 2_000_000, saved: 150_000 },
  };
  const spend: ActionLogEntry = {
    id: "expense-added:e2",
    at: "2026-08-10T00:00:00.000Z",
    type: "expense_added",
    source: "sms",
    cycleId: "rev-1",
    title: "Expense added",
    amounts: { amount: 20_000 },
  };
  const ended: ActionLogEntry = {
    id: "cycle-ended:arch-1",
    at: "2026-08-19T00:00:00.000Z",
    type: "cycle_ended",
    source: "ui",
    cycleId: "rev-1",
    title: "Cycle ended",
    amounts: { spent: 20_000, saved: 150_000, balance: 2_000_000 },
    meta: { label: "Aug 1 – Aug 22" },
  };
  const live: ActionLogEntry = {
    id: "cycle-started:rev-2",
    at: "2026-08-19T00:00:01.000Z",
    type: "cycle_started",
    source: "ui",
    cycleId: "rev-2",
    title: "Cycle started",
    amounts: { balance: 3_000_000 },
  };
  const groups = groupActionLogs([started, spend, ended, live], "rev-2");
  checks.push(["groups live cycle first", groups[0]?.live === true && groups[0]?.id === "rev-2"]);
  checks.push([
    "collapsed closed cycle uses ended amounts",
    groups[1]?.amounts.spent === 20_000 && groups[1]?.amounts.saved === 150_000,
  ]);
  checks.push(["new cycle group does not swallow old logs", groups[1]?.entries.length === 3]);
}

{
  const parsed = normalizeActionLogDoc({
    updatedAt: "2026-08-19T00:00:00.000Z",
    entries: [
      {
        id: "ok",
        at: "2026-08-19T00:00:00.000Z",
        type: "expense_added",
        source: "ui",
        cycleId: null,
        title: "Expense added",
      },
      { id: "bad" },
    ],
  });
  checks.push(["normalize drops invalid entries", parsed.entries.length === 1]);
}

{
  const sms = smsActionLog({
    at: now.toISOString(),
    smsKey: "sms:abc",
    cycleId: "rev-old",
    outcome: "skipped",
    skipped: "not_debit",
  });
  checks.push(["sms skip is api_sms_skipped", sms.type === "api_sms_skipped"]);
  const cron = cronActionLog({
    at: now.toISOString(),
    calendarDate: "2026-08-20",
    cycleId: "rev-old",
    outcome: "ok",
    achievementCount: 4,
    earnedCount: 2,
  });
  checks.push(["cron success is cron_ran", cron.type === "cron_ran"]);
}

{
  const taxable = expenseHasNoTax();
  checks.push(["self-tax is absent from new spending logs", taxable]);
}

function expenseHasNoTax(): boolean {
  const prev = createDefaultAppData();
  const added = addExpense(prev, {
    amount: 10_000,
    category: "food",
    note: "tea",
    date: today,
    id: "t1",
  });
  const logs = diffActionLogs(prev, added.data, { source: "sms" });
  return logs[0]?.amounts?.selfTax === undefined;
}

{
  const prev = { ...baseCycle(), wishes: [{
    id: "priority-goal", name: "Monitor", amount: 900_000, createdAt: "2026-08-01T00:00:00.000Z",
  }] };
  const prioritized = { ...prev, wishes: prev.wishes.map(w => ({ ...w, priority: true })) };
  const cleared = { ...prev, wishes: prev.wishes.map(w => ({ ...w, priority: false })) };
  const enabledLogs = diffActionLogs(prev, prioritized, { source: "ui", at: "2026-08-19T12:00:00.000Z" });
  const clearedLogs = diffActionLogs(prioritized, cleared, { source: "ui", at: "2026-08-19T12:01:00.000Z" });
  const enabledAgain = diffActionLogs(cleared, prioritized, { source: "ui", at: "2026-08-19T12:02:00.000Z" });
  checks.push(
    ["тэргүүлэх байдал enabled is logged", enabledLogs.length === 1 && enabledLogs[0].title === "Авах жагсаалтын тэргүүлэх байр суурь идэвхтэй" && enabledLogs[0].meta?.priority === true],
    ["тэргүүлэх байдал cleared is logged", clearedLogs.length === 1 && clearedLogs[0].title === "Авах жагсаалтын тэргүүн зэргийг арилгав" && clearedLogs[0].meta?.priority === false],
    ["repeated priority changes have distinct log ids", enabledAgain[0]?.id !== enabledLogs[0]?.id],
    ["legacy priority defaults do not create a log", diffActionLogs(prev, cleared, { source: "ui" }).length === 0],
  );
}

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label);
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log(`\n✅ ${checks.length} action-log checks passed`);
