/**
 * Run: npx tsx src/modules/savings/lib/merge.test.ts
 */
import { mergePlannerSettings } from "./merge";
import {
  createDefaultSettings,
  TDBM_COMPOUND,
  normalizePlannerSettings,
  type DepositLogEntry,
} from "./defaults";

function deposit(id: string, amount: number): DepositLogEntry {
  return { id, amount, date: "2026-08-23", note: id };
}

const base = createDefaultSettings();
const local = {
  ...base,
  balance: base.balance + 1000,
  inflationRate: 6,
  depositHistory: [deposit("phone", 1000), ...base.depositHistory],
};
const remote = {
  ...base,
  balance: base.balance + 1500,
  annualRate: 13,
  accountNumber: "1234567890",
  depositHistory: [deposit("pc", 1500), ...base.depositHistory],
};

const merged = mergePlannerSettings({
  base,
  local,
  remote,
  localUpdatedAt: "2026-08-23T11:00:00.000Z",
  remoteUpdatedAt: "2026-08-23T12:00:00.000Z",
});

const ids = new Set(merged.depositHistory.map((d) => d.id));

const checks: Array<[string, boolean]> = [
  ["keeps both deposits", ids.has("phone") && ids.has("pc")],
  ["balance adds both deltas", merged.balance === base.balance + 2500],
  ["local-only scalar kept", merged.inflationRate === 6],
  ["remote-only scalar kept", merged.annualRate === 13],
  ["remote account number kept", merged.accountNumber === "1234567890"],
];

const migrated = normalizePlannerSettings({
  annualRate: 12.7,
  balance: 100_062.62,
  monthlyContribution: 0,
  productId: "legacy",
});
const fromGolomt = normalizePlannerSettings({
  annualRate: 18,
  balance: 0,
  monthlyContribution: 300_000,
  productId: "golomt-national-savings",
  termMonths: 12,
});
const alreadyTdbm = normalizePlannerSettings({
  ...createDefaultSettings(),
  balance: 2_000_000,
});
const withAccount = normalizePlannerSettings({
  ...createDefaultSettings(),
  accountNumber: "  5034123456  ",
});

const migrateChecks: Array<[string, boolean]> = [
  ["legacy 12.7% becomes TDBM 12.7%", migrated.annualRate === TDBM_COMPOUND.annualRate],
  ["legacy balance becomes 1.3M", migrated.balance === TDBM_COMPOUND.startingBalance],
  ["legacy monthly cleared", migrated.monthlyContribution === 0],
  ["legacy product id stamped", migrated.productId === TDBM_COMPOUND.productId],
  ["legacy term is 24 months", migrated.termMonths === 24],
  ["legacy monthly rate is 1.06", migrated.monthlyRate === TDBM_COMPOUND.monthlyRate],
  ["golomt 18% becomes TDBM", fromGolomt.annualRate === TDBM_COMPOUND.annualRate],
  ["golomt 300k monthly cleared", fromGolomt.monthlyContribution === 0],
  ["golomt balance becomes 1.3M", fromGolomt.balance === TDBM_COMPOUND.startingBalance],
  ["golomt term becomes 24", fromGolomt.termMonths === 24],
  ["existing TDBM balance kept", alreadyTdbm.balance === 2_000_000],
  ["account number trimmed", withAccount.accountNumber === "5034123456"],
  ["missing account number is empty", migrated.accountNumber === ""],
];

let failed = 0;
for (const [label, ok] of [...checks, ...migrateChecks]) {
  if (!ok) {
    failed += 1;
    console.error("FAIL", label, { merged, migrated, fromGolomt, alreadyTdbm });
  } else {
    console.log("ok  ", label);
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\n✅ savings merge checks passed");
