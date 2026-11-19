import {
  mergeAdditiveNumber,
  mergeById,
  mergeByKey,
  newerSide,
  pickScalar,
  type MergeArgs,
} from "@/lib/merge";
import {
  createDefaultSettings,
  type DepositLogEntry,
  type PlannerSettings,
} from "./defaults";
import { RETIREMENT_AGE, createSavingsGoals, mergeSavingsGoals } from "./goals";

function depositKey(entry: DepositLogEntry): string {
  if (entry.source === "spend" && entry.sourceId) {
    return `spend:${entry.sourceId}`;
  }
  return `id:${entry.id}`;
}

export function mergePlannerSettings(
  args: MergeArgs<PlannerSettings>,
): PlannerSettings {
  const { base, local, remote } = args;
  const newer = newerSide(args.localUpdatedAt, args.remoteUpdatedAt);
  const origin = base ?? createDefaultSettings();

  const pick = <K extends keyof PlannerSettings>(key: K): PlannerSettings[K] =>
    pickScalar(base ? origin[key] : undefined, local[key], remote[key], newer);

  const depositHistory = mergeByKey(
    base?.depositHistory ?? null,
    local.depositHistory,
    remote.depositHistory,
    newer,
    depositKey,
  );
  // Reminder receipts are idempotent money events. Merge the ordinary balance
  // separately, then add the merged ledger once (including concurrent retries).
  const receiptTotal = (rows: DepositLogEntry[], interestOnly = false) =>
    rows
      .filter(
        (row) =>
          row.reminderKind &&
          (!interestOnly || row.reminderKind === "interest"),
      )
      .reduce((sum, row) => sum + row.amount, 0);
  const mergeMoney = (
    key: "balance" | "totalInterestEarned",
    interestOnly = false,
  ) => {
    const localRest =
      local[key] - receiptTotal(local.depositHistory, interestOnly);
    const remoteRest =
      remote[key] - receiptTotal(remote.depositHistory, interestOnly);
    const rest = base
      ? mergeAdditiveNumber(
          base[key] - receiptTotal(base.depositHistory, interestOnly),
          localRest,
          remoteRest,
        )
      : pickScalar(undefined, localRest, remoteRest, newer);
    return (
      Math.round((rest + receiptTotal(depositHistory, interestOnly)) * 100) /
      100
    );
  };

  return {
    goals: mergeSavingsGoals({
      ...args, base: base?.goals ?? null,
      local: local.goals ?? createSavingsGoals(), remote: remote.goals ?? createSavingsGoals(),
    }),
    reminderStartMonth: [local.reminderStartMonth, remote.reminderStartMonth]
      .filter((v): v is string => Boolean(v))
      .sort()[0],
    balance: mergeMoney("balance"),
    birthday: pick("birthday"),
    annualRate: pick("annualRate"),
    monthlyRate: pick("monthlyRate"),
    effectiveAnnualRate: pick("effectiveAnnualRate"),
    openingChannel: pick("openingChannel"),
    taxRate: pick("taxRate"),
    targetRetirementAge: RETIREMENT_AGE,
    inflationRate: pick("inflationRate"),
    monthlyContribution: pick("monthlyContribution"),
    contributionStartDate: pick("contributionStartDate"),
    contributionEndDate: pick("contributionEndDate"),
    withInflation: pick("withInflation"),
    productId: pick("productId"),
    productName: pick("productName"),
    termMonths: pick("termMonths"),
    baseRate: pick("baseRate"),
    assumeBonus: pick("assumeBonus"),
    termStartDate: pick("termStartDate"),
    accountNumber: pick("accountNumber"),
    accrualOpeningBalance: pick("accrualOpeningBalance"),
    interestBaselines: mergeByKey(
      base?.interestBaselines ?? null,
      local.interestBaselines,
      remote.interestBaselines,
      newer,
      (row) => row.month,
    ),
    interestRateHistory: mergeByKey(
      base?.interestRateHistory ?? null,
      local.interestRateHistory,
      remote.interestRateHistory,
      newer,
      (row) => row.effectiveDate,
    ),
    interestAccrualRules: pick("interestAccrualRules"),
    foreseeScenarios: mergeById(
      base?.foreseeScenarios ?? null,
      local.foreseeScenarios,
      remote.foreseeScenarios,
      newer,
    ),
    depositHistory,
    totalInterestEarned: mergeMoney("totalInterestEarned", true),
  };
}
