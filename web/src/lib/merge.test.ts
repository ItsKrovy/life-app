/**
 * Run: npx tsx src/lib/merge.test.ts
 */
import {
  mergeAdditiveNumber,
  mergeById,
  newerSide,
  pickScalar,
  sameJson,
} from "./merge";

const checks: Array<[string, boolean]> = [
  ["sameJson true", sameJson({ a: 1 }, { a: 1 })],
  ["sameJson false", !sameJson({ a: 1 }, { a: 2 })],
  ["sameJson ignores nested jsonb key order", sameJson(
    { expenses: [{ id: "expense", amount: 3600 }], budget: { dailyLimit: 80000, monthlyLimit: undefined } },
    { budget: { dailyLimit: 80000 }, expenses: [{ amount: 3600, id: "expense" }] },
  )],
  ["sameJson preserves array order", !sameJson([1, 2], [2, 1])],
  ["sameJson distinguishes absent and null", !sameJson({}, { amount: null })],
  ["newerSide prefers later", newerSide("2026-08-23T10:00:00Z", "2026-08-23T12:00:00Z") === "remote"],
  ["newerSide ties go local", newerSide("2026-08-23T12:00:00Z", "2026-08-23T12:00:00Z") === "local"],
  [
    "pickScalar keeps local add",
    pickScalar("a", "b", "a", "remote") === "b",
  ],
  [
    "pickScalar keeps remote add",
    pickScalar("a", "a", "c", "local") === "c",
  ],
  [
    "pickScalar both changed uses newer",
    pickScalar("a", "b", "c", "remote") === "c",
  ],
  ["additive both adds", mergeAdditiveNumber(100, 150, 225) === 275],
  ["additive floors at 0", mergeAdditiveNumber(100, 0, 0) === 0],
];

type Row = { id: string; n: number };

const base: Row[] = [
  { id: "a", n: 1 },
  { id: "b", n: 2 },
];
const local: Row[] = [
  { id: "a", n: 1 },
  { id: "c", n: 3 },
];
const remote: Row[] = [
  { id: "a", n: 1 },
  { id: "b", n: 2 },
  { id: "d", n: 4 },
];

const merged = mergeById(base, local, remote, "remote");
const byId = Object.fromEntries(merged.map((r) => [r.id, r]));

checks.push(
  ["union keeps local add", Boolean(byId.c)],
  ["union keeps remote add", Boolean(byId.d)],
  ["local delete of b drops b", !byId.b],
  ["shared a remains", Boolean(byId.a)],
);

const bothEdit = mergeById(
  [{ id: "a", n: 1 }],
  [{ id: "a", n: 2 }],
  [{ id: "a", n: 3 }],
  "remote",
);
checks.push(["both edits prefer newer", bothEdit[0]?.n === 3]);

const deleteVsEdit = mergeById(
  [{ id: "a", n: 1 }],
  [],
  [{ id: "a", n: 9 }],
  "local",
);
checks.push(["delete vs edit keeps the edit", deleteVsEdit[0]?.n === 9]);

const reorderedDeletion = mergeById(
  [{ id: "expense", n: 3600 }],
  [],
  [{ n: 3600, id: "expense" }],
  "remote",
);
checks.push(["jsonb key reordering cannot resurrect a deleted row", reorderedDeletion.length === 0]);

const noBase = mergeById(null, local, remote, "remote");
const noBaseIds = new Set(noBase.map((r) => r.id));
checks.push(
  ["no base unions local", noBaseIds.has("c")],
  ["no base unions remote", noBaseIds.has("d")],
  ["no base cannot drop shared", noBaseIds.has("a") && noBaseIds.has("b")],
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
console.log("\n✅ merge helper checks passed");
