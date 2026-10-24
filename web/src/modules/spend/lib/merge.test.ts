/**
 * Run: npx tsx src/modules/spend/lib/merge.test.ts
 */
import { mergeAppData } from "./merge";
import { createDefaultAppData, type AppData, type Expense } from "../types";
import { collectSelfTax, resolveSelfTax, selfTaxOnAmount } from "./selfTax";

function expense(
  partial: Partial<Expense> & Pick<Expense, "id" | "amount">,
): Expense {
  return {
    category: "food",
    note: "item",
    date: "2026-08-23",
    createdAt: "2026-08-23T10:00:00.000Z",
    taxedAmount: partial.amount,
    ...partial,
  };
}

function withExpense(data: AppData, e: Expense): AppData {
  const selfTax = collectSelfTax(resolveSelfTax(data.selfTax), e.amount);
  return {
    ...data,
    expenses: [e, ...data.expenses],
    selfTax,
    updatedAt: e.createdAt,
  };
}

const base = createDefaultAppData();
base.updatedAt = "2026-08-23T09:00:00.000Z";

const phone = withExpense(
  { ...base, updatedAt: "2026-08-23T11:00:00.000Z" },
  expense({ id: "phone", amount: 1000, note: "phone", createdAt: "2026-08-23T11:00:00.000Z" }),
);
const pc = withExpense(
  { ...base, updatedAt: "2026-08-23T12:00:00.000Z" },
  expense({ id: "pc", amount: 1500, note: "pc", createdAt: "2026-08-23T12:00:00.000Z" }),
);

const combined = mergeAppData({
  base,
  local: phone,
  remote: pc,
  localUpdatedAt: phone.updatedAt,
  remoteUpdatedAt: pc.updatedAt,
});

const ids = combined.expenses.map((e) => e.id).sort();
const expectedAccrued =
  selfTaxOnAmount(1000) + selfTaxOnAmount(1500);

const deletedLocal: AppData = {
  ...base,
  expenses: [expense({ id: "keep", amount: 200 })],
  updatedAt: "2026-08-23T11:00:00.000Z",
};
const addedRemote: AppData = {
  ...base,
  expenses: [
    expense({ id: "gone", amount: 100 }),
    expense({ id: "keep", amount: 200 }),
    expense({ id: "new", amount: 300 }),
  ],
  updatedAt: "2026-08-23T12:00:00.000Z",
};
const withGone: AppData = {
  ...base,
  expenses: [
    expense({ id: "gone", amount: 100 }),
    expense({ id: "keep", amount: 200 }),
  ],
};
const afterDelete = mergeAppData({
  base: withGone,
  local: deletedLocal,
  remote: addedRemote,
  localUpdatedAt: deletedLocal.updatedAt,
  remoteUpdatedAt: addedRemote.updatedAt,
});
const afterDeleteIds = new Set(afterDelete.expenses.map((e) => e.id));

const bothEdited = mergeAppData({
  base: {
    ...base,
    expenses: [expense({ id: "x", amount: 100, note: "old" })],
  },
  local: {
    ...base,
    expenses: [expense({ id: "x", amount: 100, note: "phone" })],
    updatedAt: "2026-08-23T11:00:00.000Z",
  },
  remote: {
    ...base,
    expenses: [expense({ id: "x", amount: 100, note: "pc" })],
    updatedAt: "2026-08-23T12:00:00.000Z",
  },
  localUpdatedAt: "2026-08-23T11:00:00.000Z",
  remoteUpdatedAt: "2026-08-23T12:00:00.000Z",
});

const noBase = mergeAppData({
  base: null,
  local: phone,
  remote: pc,
  localUpdatedAt: phone.updatedAt,
  remoteUpdatedAt: pc.updatedAt,
});

const checks: Array<[string, boolean]> = [
  ["keeps phone expense", ids.includes("phone")],
  ["keeps pc expense", ids.includes("pc")],
  ["no duplicate ids", combined.expenses.length === 2],
  ["accrued is sum of both taxes", combined.selfTax.accrued === expectedAccrued],
  ["delete drops gone", !afterDeleteIds.has("gone")],
  ["delete keeps local leftover", afterDeleteIds.has("keep")],
  ["delete keeps remote add", afterDeleteIds.has("new")],
  ["both edits prefer newer note", bothEdited.expenses[0]?.note === "pc"],
  ["both edits stay one row", bothEdited.expenses.length === 1],
  ["no-base still unions both", noBase.expenses.length === 2],
  [
    "no-base accrued includes both taxes",
    noBase.selfTax.accrued === expectedAccrued,
  ],
];

const wishlistBase: AppData = { ...base, wishes: [
  { id: "goal", name: "Monitor", amount: 900_000, createdAt: "2026-08-01T00:00:00.000Z" },
] };
const priorityEdit = { ...wishlistBase, wishes: wishlistBase.wishes.map(w => ({ ...w, priority: true })) };
const mergedPriority = mergeAppData({
  base: wishlistBase,
  local: priorityEdit,
  remote: { ...pc, wishes: wishlistBase.wishes },
  localUpdatedAt: phone.updatedAt,
  remoteUpdatedAt: pc.updatedAt,
});
const mergedClearedPriority = mergeAppData({
  base: priorityEdit,
  local: { ...wishlistBase, wishes: wishlistBase.wishes.map(w => ({ ...w, priority: false })) },
  remote: { ...pc, wishes: priorityEdit.wishes },
  localUpdatedAt: phone.updatedAt,
  remoteUpdatedAt: pc.updatedAt,
});
checks.push(
  ["priority survives a newer remote expense", mergedPriority.wishes[0]?.priority === true && mergedPriority.expenses.some(e => e.id === "pc")],
  ["clearing priority survives a newer remote expense", mergedClearedPriority.wishes[0]?.priority === false],
);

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
console.log("\n✅ spend merge checks passed");
