/**
 * Run: npx tsx src/modules/spend/lib/lifetime-cache.test.ts
 */
import { nowInTimeZone } from "../../../lib/timezone";
import { createDefaultAppData, type AppData, type Expense } from "../types";
import { lifetimeSummary } from "./lifetime";
import {
  buildLifetimeCache,
  emptyLifetimeCache,
  isLifetimeCachePopulated,
  mergeLifetimeCache,
  normalizeLifetimeCache,
  parseLifetimeCache,
} from "./lifetime-cache";

const instant = new Date("2026-09-06T16:02:00.000Z");

function expense(
  partial: Partial<Expense> & Pick<Expense, "id" | "amount" | "date">,
): Expense {
  return {
    category: "food",
    note: "item",
    createdAt: `${partial.date}T12:00:00.000Z`,
    ...partial,
  };
}

const data: AppData = {
  ...createDefaultAppData(),
  expenses: [
    expense({ id: "live-1", amount: 20_000, date: "2026-08-10", note: "coffee" }),
    expense({
      id: "live-sav",
      amount: 150_000,
      date: "2026-08-01",
      category: "savings",
      kind: "savings",
      note: "Send to savings",
    }),
  ],
  revenue: {
    payday: 22,
    entries: [
      {
        id: "rev-live",
        amount: 2_000_000,
        receivedOn: "2026-08-01",
        createdAt: "2026-08-01T00:00:00.000Z",
      },
    ],
    endDate: "2026-08-22",
    spendFrom: "2026-08-01",
    setupMode: "balance",
  },
};

const cache = buildLifetimeCache(data, instant);
const expected = lifetimeSummary(
  data,
  nowInTimeZone("Asia/Ulaanbaatar", instant),
);

const roundTrip = parseLifetimeCache(JSON.parse(JSON.stringify(cache)));

const checks: Array<[string, boolean]> = [
  ["calendar date is Mongolia 2026-09-07", cache.calendarDate === "2026-09-07"],
  ["time zone is Ulaanbaatar", cache.timeZone === "Asia/Ulaanbaatar"],
  ["total spend matches live summary", cache.summary.totalSpend === expected.totalSpend],
  ["achievements are included", cache.summary.achievements.length === 150],
  [
    "category breakdown skips savings",
    cache.categoryBreakdown.every((row) => row.category !== "savings") &&
      cache.categoryBreakdown.some((row) => row.category === "food"),
  ],
  ["round-trip parse keeps totals", roundTrip?.summary.totalSpend === cache.summary.totalSpend],
  ["garbage payload is rejected", parseLifetimeCache({ foo: 1 }) === null],
  ["null payload is rejected", parseLifetimeCache(null) === null],
  ["empty cache is not populated", !isLifetimeCachePopulated(emptyLifetimeCache())],
  ["normalize garbage is empty", !isLifetimeCachePopulated(normalizeLifetimeCache({ foo: 1 }))],
  ["normalize round-trip is populated", isLifetimeCachePopulated(normalizeLifetimeCache(cache))],
];

const older = { ...cache, generatedAt: "2026-09-06T16:02:00.000Z" };
const newer = { ...cache, generatedAt: "2026-09-07T16:02:00.000Z" };
const mergeArgs = (
  local: typeof cache,
  remote: typeof cache,
) => ({
  base: null,
  local,
  remote,
  localUpdatedAt: local.generatedAt,
  remoteUpdatedAt: remote.generatedAt,
});

checks.push(
  [
    "merge keeps newer remote",
    mergeLifetimeCache(mergeArgs(older, newer)).generatedAt === newer.generatedAt,
  ],
  [
    "merge keeps newer local",
    mergeLifetimeCache(mergeArgs(newer, older)).generatedAt === newer.generatedAt,
  ],
  [
    "merge empty local takes remote",
    mergeLifetimeCache(
      mergeArgs(emptyLifetimeCache(), cache),
    ).generatedAt === cache.generatedAt,
  ],
);

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, {
      calendarDate: cache.calendarDate,
      totalSpend: cache.summary.totalSpend,
      expectedSpend: expected.totalSpend,
      categories: cache.categoryBreakdown.map((row) => row.category),
    });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ lifetime cache checks passed");
