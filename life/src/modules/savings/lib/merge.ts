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

  return {
    balance: base
      ? mergeAdditiveNumber(base.balance, local.balance, remote.balance)
      : pickScalar(undefined, local.balance, remote.balance, newer),
    birthday: pick("birthday"),
    annualRate: pick("annualRate"),
    monthlyRate: pick("monthlyRate"),
    effectiveAnnualRate: pick("effectiveAnnualRate"),
    openingChannel: pick("openingChannel"),
    taxRate: pick("taxRate"),
    targetRetirementAge: pick("targetRetirementAge"),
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
    foreseeScenarios: mergeById(
      base?.foreseeScenarios ?? null,
      local.foreseeScenarios,
      remote.foreseeScenarios,
      newer,
    ),
    depositHistory: mergeByKey(
      base?.depositHistory ?? null,
      local.depositHistory,
      remote.depositHistory,
      newer,
      depositKey,
    ),
    totalInterestEarned: base
      ? mergeAdditiveNumber(
          base.totalInterestEarned,
          local.totalInterestEarned,
          remote.totalInterestEarned,
        )
      : pickScalar(
          undefined,
          local.totalInterestEarned,
          remote.totalInterestEarned,
          newer,
        ),
  };
}
