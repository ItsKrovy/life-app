import { RETIREMENT_AGE, createSavingsGoals, normalizeSavingsGoals, type SavingsGoals } from "./goals";

/** TDBM — Compound interest term deposit (Хүүгээс хүү боддог нийлмэл хүүт хадгаламж). */
export type TdbmChannel = "online" | "branch";
export type TdbmTerm = 12 | 24;

export const TDBM_RATES = {
  12: {
    online: { monthlyRate: 1.03, annualRate: 12.3, effectiveAnnualRate: 12.91 },
    branch: { monthlyRate: 1.02, annualRate: 12.2, effectiveAnnualRate: 12.8 },
  },
  24: {
    online: { monthlyRate: 1.06, annualRate: 12.7, effectiveAnnualRate: 13.35 },
    branch: { monthlyRate: 1.05, annualRate: 12.6, effectiveAnnualRate: 13.24 },
  },
} as const;

export function isTdbmTerm(n: number): n is TdbmTerm {
  return n === 12 || n === 24;
}

export function isTdbmChannel(v: string): v is TdbmChannel {
  return v === "online" || v === "branch";
}

export function tdbmRates(term: TdbmTerm, channel: TdbmChannel) {
  return TDBM_RATES[term][channel];
}

export const TDBM_COMPOUND = {
  productId: "tdbm-compound",
  productName: "Compound interest term deposit",
  bank: "TDBM",
  termMonths: 24 as TdbmTerm,
  openingChannel: "online" as TdbmChannel,
  monthlyRate: TDBM_RATES[24].online.monthlyRate,
  annualRate: TDBM_RATES[24].online.annualRate,
  effectiveAnnualRate: TDBM_RATES[24].online.effectiveAnnualRate,
  startingBalance: 1_300_000,
} as const;

/** Closed Golomt national-savings account — used only to migrate stored planner state. */
const GOLOMT_PRODUCT_ID = "golomt-national-savings";
const GOLOMT_RATE = 18;
const LEGACY_RATE = 12.7;

export const REAL_ACCOUNT = {
  balance: TDBM_COMPOUND.startingBalance,
  birthday: "1998-11-23",
  annualRate: TDBM_COMPOUND.annualRate,
  monthlyRate: TDBM_COMPOUND.monthlyRate,
  effectiveAnnualRate: TDBM_COMPOUND.effectiveAnnualRate,
  openingChannel: TDBM_COMPOUND.openingChannel,
  baseRate: TDBM_COMPOUND.annualRate,
  taxRate: 10,
  targetRetirementAge: RETIREMENT_AGE,
  inflationRate: 5.5,
  monthlyContribution: 0,
  contributionStartDate: null as string | null,
  contributionEndDate: null as string | null,
  productId: TDBM_COMPOUND.productId,
  productName: TDBM_COMPOUND.productName,
  termMonths: TDBM_COMPOUND.termMonths,
  assumeBonus: true,
  termStartDate: null as string | null,
  accountNumber: "",
} as const;

export const STORAGE_KEY = "mnt-planner-v1";
export const THEME_KEY = "mnt-planner-theme";

export type ForeseeScenario = {
  id: string;
  name: string;
  type: "one-time" | "monthly";
  amount: number;
  startDate?: string;
  createdAt: string;
  applied?: boolean;
};

export type DepositLogEntry = {
  reminderKind?: "interest" | "transfer";
  id: string;
  amount: number;
  date: string;
  note?: string;
  /** Which module created this row — used to upsert/remove spend transfers. */
  source?: "spend" | "manual" | "foresee";
  /** Stable id from the source module (usually a spend expense id). */
  sourceId?: string;
  /** Bank value date. Falls back to `date` for older rows. */
  valueDate?: string;
  /** Month whose interest this bank credit settles (YYYY-MM). */
  earningMonth?: string;
  /** Earlier confirmed values retained when a bank credit is corrected. */
  corrections?: { amount: number; date: string; correctedAt: string }[];
  /** Durable companion operation for spend/data.json; replayed until its receipt exists. */
  selfTaxTransfer?: { cycleEntryId: string; accrued: number };
};

export type InterestBaseline = {
  month: string;
  amount: number;
  kind: "gross" | "net";
  /** The bank amount includes interest through this date, inclusive. */
  accruedThrough: string;
  updatedAt: string;
};

export type InterestRateChange = {
  effectiveDate: string;
  annualRate: number;
};

export type InterestAccrualRules = {
  dayCountBasis: 365 | 366;
  roundDaily: boolean;
  includeToday: boolean;
  transactionEligibleSameDay: boolean;
  timezone: string;
};

export type PlannerSettings = {
  goals: SavingsGoals;
  /** First month enrolled in reminders; older pending periods remain visible. */
  reminderStartMonth?: string;
  balance: number;
  birthday: string;
  annualRate: number;
  monthlyRate: number;
  effectiveAnnualRate: number;
  openingChannel: TdbmChannel;
  taxRate: number;
  targetRetirementAge: number;
  inflationRate: number;
  monthlyContribution: number;
  contributionStartDate: string | null;
  contributionEndDate: string | null;
  withInflation: boolean;
  foreseeScenarios: ForeseeScenario[];
  depositHistory: DepositLogEntry[];
  totalInterestEarned: number;
  productId: string;
  productName: string;
  termMonths: number;
  baseRate: number;
  assumeBonus: boolean;
  termStartDate: string | null;
  /** TDBM deposit account number — stored so it can be copied without internet bank. */
  accountNumber: string;
  /** Confirmed eligible principal at the start of this date. */
  accrualOpeningBalance?: { amount: number; effectiveDate: string };
  interestBaselines: InterestBaseline[];
  interestRateHistory: InterestRateChange[];
  interestAccrualRules: InterestAccrualRules;
};

export function createDefaultSettings(): PlannerSettings {
  return {
    goals: createSavingsGoals(),
    balance: REAL_ACCOUNT.balance,
    birthday: REAL_ACCOUNT.birthday,
    annualRate: REAL_ACCOUNT.annualRate,
    monthlyRate: REAL_ACCOUNT.monthlyRate,
    effectiveAnnualRate: REAL_ACCOUNT.effectiveAnnualRate,
    openingChannel: REAL_ACCOUNT.openingChannel,
    taxRate: REAL_ACCOUNT.taxRate,
    targetRetirementAge: REAL_ACCOUNT.targetRetirementAge,
    inflationRate: REAL_ACCOUNT.inflationRate,
    monthlyContribution: REAL_ACCOUNT.monthlyContribution,
    contributionStartDate: REAL_ACCOUNT.contributionStartDate,
    contributionEndDate: REAL_ACCOUNT.contributionEndDate,
    withInflation: false,
    foreseeScenarios: [],
    depositHistory: [],
    totalInterestEarned: 0,
    productId: REAL_ACCOUNT.productId,
    productName: REAL_ACCOUNT.productName,
    termMonths: REAL_ACCOUNT.termMonths,
    baseRate: REAL_ACCOUNT.baseRate,
    assumeBonus: REAL_ACCOUNT.assumeBonus,
    termStartDate: REAL_ACCOUNT.termStartDate,
    accountNumber: REAL_ACCOUNT.accountNumber,
    interestBaselines: [],
    interestRateHistory: [],
    interestAccrualRules: {
      dayCountBasis: 365,
      roundDaily: true,
      includeToday: false,
      transactionEligibleSameDay: true,
      timezone: "Asia/Ulaanbaatar",
    },
  };
}

/**
 * Fill new fields and, if the stored copy is still the closed Golomt or
 * 12.7% demand account, switch it to the TDBM 24-month compound deposit.
 */
export function normalizePlannerSettings(raw: unknown): PlannerSettings {
  const defaults = createDefaultSettings();
  if (!raw || typeof raw !== "object") return defaults;
  const s = raw as Partial<PlannerSettings> & { openingChannel?: string };
  const rawChannel = s.openingChannel ?? "";
  const channel: TdbmChannel = isTdbmChannel(rawChannel)
    ? rawChannel
    : defaults.openingChannel;
  const rawTerm = s.termMonths ?? NaN;
  const term: TdbmTerm = isTdbmTerm(rawTerm)
    ? rawTerm
    : TDBM_COMPOUND.termMonths;
  const rates = tdbmRates(term, channel);

  const merged: PlannerSettings = {
    ...defaults,
    ...s,
    targetRetirementAge: RETIREMENT_AGE,
    goals: normalizeSavingsGoals(s.goals),
    reminderStartMonth:
      typeof s.reminderStartMonth === "string" &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(s.reminderStartMonth)
        ? s.reminderStartMonth
        : undefined,
    openingChannel: channel,
    monthlyRate:
      typeof s.monthlyRate === "number" && Number.isFinite(s.monthlyRate)
        ? s.monthlyRate
        : rates.monthlyRate,
    effectiveAnnualRate:
      typeof s.effectiveAnnualRate === "number" &&
      Number.isFinite(s.effectiveAnnualRate)
        ? s.effectiveAnnualRate
        : rates.effectiveAnnualRate,
    foreseeScenarios: Array.isArray(s.foreseeScenarios)
      ? s.foreseeScenarios
      : defaults.foreseeScenarios,
    depositHistory: Array.isArray(s.depositHistory)
      ? s.depositHistory
      : defaults.depositHistory,
    accountNumber:
      typeof s.accountNumber === "string"
        ? s.accountNumber.trim()
        : defaults.accountNumber,
    accrualOpeningBalance:
      s.accrualOpeningBalance &&
      Number.isFinite(s.accrualOpeningBalance.amount) &&
      /^\d{4}-\d{2}-\d{2}$/.test(s.accrualOpeningBalance.effectiveDate)
        ? s.accrualOpeningBalance
        : undefined,
    interestBaselines: Array.isArray(s.interestBaselines)
      ? s.interestBaselines.filter(
          (row): row is InterestBaseline =>
            Boolean(row) &&
            typeof row.month === "string" &&
            typeof row.accruedThrough === "string" &&
            Number.isFinite(row.amount) &&
            (row.kind === "gross" || row.kind === "net"),
        )
      : [],
    interestRateHistory: Array.isArray(s.interestRateHistory)
      ? s.interestRateHistory.filter(
          (row): row is InterestRateChange =>
            Boolean(row) &&
            typeof row.effectiveDate === "string" &&
            Number.isFinite(row.annualRate),
        )
      : [],
    interestAccrualRules: {
      ...defaults.interestAccrualRules,
      ...(s.interestAccrualRules ?? {}),
      includeToday: false,
      dayCountBasis:
        s.interestAccrualRules?.dayCountBasis === 366 ? 366 : 365,
      timezone:
        typeof s.interestAccrualRules?.timezone === "string"
          ? s.interestAccrualRules.timezone
          : defaults.interestAccrualRules.timezone,
    },
  };
  return migrateClosedLegacyAccount(merged, s);
}

function migrateClosedLegacyAccount(
  merged: PlannerSettings,
  raw: Partial<PlannerSettings>,
): PlannerSettings {
  if (raw.productId === TDBM_COMPOUND.productId) return merged;

  const wasGolomt =
    raw.productId === GOLOMT_PRODUCT_ID || raw.annualRate === GOLOMT_RATE;
  const wasLegacyDemand = raw.annualRate === LEGACY_RATE;
  if (!wasGolomt && !wasLegacyDemand) return merged;

  const rates = tdbmRates(
    TDBM_COMPOUND.termMonths,
    TDBM_COMPOUND.openingChannel,
  );

  return {
    ...merged,
    productId: TDBM_COMPOUND.productId,
    productName: TDBM_COMPOUND.productName,
    openingChannel: TDBM_COMPOUND.openingChannel,
    termMonths: TDBM_COMPOUND.termMonths,
    monthlyRate: rates.monthlyRate,
    annualRate: rates.annualRate,
    effectiveAnnualRate: rates.effectiveAnnualRate,
    baseRate: rates.annualRate,
    assumeBonus: true,
    monthlyContribution: 0,
    contributionStartDate: null,
    contributionEndDate: null,
    balance: TDBM_COMPOUND.startingBalance,
  };
}
