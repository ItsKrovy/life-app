import { mergeById, newerSide, pickScalar, type MergeArgs } from "@/lib/merge";
import { calendarDuration, formatCalendarDuration } from "./calendar-countdown";

export const RETIREMENT_ACCOUNT_ID = "retirement";
export const EMERGENCY_FUND_ACCOUNT_ID = "emergency-fund";
export const RETIREMENT_AGE = 60;
export const MAX_SAVINGS_AMOUNT = 1_000_000_000_000;
export const MAX_SAVINGS_PRIORITY = 10;
export const DEFAULT_SAVINGS_PRIORITY = 5;
export const MAX_SAVINGS_PLAN_SUMMARY_LENGTH = 2400;

export type SavingsAccount = {
  id: string;
  name: string;
  targetAmount: number | null;
  openingBalance: number;
  priority: number;
  targetDate: string | null;
  accountNumber: string;
  archived: boolean;
};

export type SavingsTransaction = {
  id: string;
  accountId: string;
  amount: number; // Signed: withdrawals are negative. Immutable money event.
  date: string;
  note: string;
  sourceExpenseId?: string;
};

export type SavingsPlanAccount = {
  id: string;
  name: string;
  balance: number;
  remaining: number | null;
  priority?: number;
  targetDate: string | null;
};

export type SavingsPlanRequest = {
  cycleId: string;
  startDate: string;
  endDate: string;
  /** Calendar date used to calculate the countdown when the plan was generated. */
  asOfDate?: string;
  income: number | null;
  availableCash: number;
  commitments: number;
  livingCosts: number;
  buffer: number;
  accounts: SavingsPlanAccount[];
};

export type SavingsAllocation = {
  accountId: string;
  amount: number;
  reason: string;
};
export type RetirementTransferImpact = {
  balanceWithoutTransfer: number;
  balanceWithTransfer: number;
};

export type SavingsPlan = SavingsPlanRequest & {
  id: string;
  createdAt: string;
  summary: string;
  allocations: SavingsAllocation[];
  source: "ai" | "manual";
  extraCommitments?: number;
  retirementImpact?: RetirementTransferImpact;
  desktopOperationId?: string;
};

export type SavingsPlanDraft = Omit<SavingsPlan, "id" | "createdAt" | "source" | "desktopOperationId">;

export type SavingsGoals = {
  retirementName: string;
  includeRetirement: boolean;
  accounts: SavingsAccount[];
  transactions: SavingsTransaction[];
  plans: SavingsPlan[];
  deletedAccountIds?: string[];
};

const DEFAULT_EMERGENCY_FUND: SavingsAccount = {
  id: EMERGENCY_FUND_ACCOUNT_ID,
  name: "Гэнэтийн зардлын сан",
  targetAmount: null,
  openingBalance: 0,
  priority: DEFAULT_SAVINGS_PRIORITY,
  targetDate: null,
  accountNumber: "",
  archived: false,
};

export function setCurrentSavingsPlan(goals: SavingsGoals, plan: SavingsPlan): SavingsGoals {
  return { ...goals, plans: [...goals.plans.filter((saved) => saved.cycleId !== plan.cycleId), plan] };
}

export function latestSavingsPlan(
  goals: SavingsGoals,
  cycleId?: string,
): SavingsPlan | undefined {
  return goals.plans
    .filter((plan) => !cycleId || plan.cycleId === cycleId)
    .reduce<SavingsPlan | undefined>(
      (latest, plan) =>
        !latest || plan.createdAt > latest.createdAt ? plan : latest,
      undefined,
    );
}

export function createSavingsGoals(): SavingsGoals {
  return {
    retirementName: "Retirement",
    includeRetirement: true,
    accounts: [{ ...DEFAULT_EMERGENCY_FUND }],
    transactions: [],
    plans: [],
  };
}

export function emergencyFundAccount(goals: SavingsGoals): SavingsAccount {
  return goals.accounts.find(({ id }) => id === EMERGENCY_FUND_ACCOUNT_ID) ?? { ...DEFAULT_EMERGENCY_FUND };
}

export function isSavingsAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_SAVINGS_AMOUNT
  );
}

export const savingsMoney = (value: number) => Math.round(value * 100) / 100;
export const isSavingsDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;

function isGoalAccountId(value: unknown): value is string {
  return validId(value) && value !== RETIREMENT_ACCOUNT_ID && value !== EMERGENCY_FUND_ACCOUNT_ID;
}

function applySavingsAccountDeletions(goals: SavingsGoals, ids: unknown[]): SavingsGoals {
  const deleted = new Set(ids.filter(isGoalAccountId));
  for (const transaction of goals.transactions)
    if (transaction.sourceExpenseId) deleted.delete(transaction.accountId);
  if (!deleted.size) return goals;
  return {
    ...goals,
    deletedAccountIds: [...deleted].sort(),
    accounts: goals.accounts.filter(({ id }) => !deleted.has(id)),
    transactions: goals.transactions.filter(({ accountId }) => !deleted.has(accountId)),
  };
}

export function deleteSavingsAccount(goals: SavingsGoals, accountId: string): SavingsGoals {
  if (!isGoalAccountId(accountId) || !goals.accounts.some(({ id }) => id === accountId)) return goals;
  if (goals.transactions.some(transaction => transaction.accountId === accountId && transaction.sourceExpenseId)) return goals;
  return applySavingsAccountDeletions(goals, [...(goals.deletedAccountIds ?? []), accountId]);
}

function parseSavingsPriority(value: unknown): number | undefined {
  if (value === "low") return 1;
  if (value === "medium") return DEFAULT_SAVINGS_PRIORITY;
  if (value === "high") return MAX_SAVINGS_PRIORITY;
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SAVINGS_PRIORITY)
    return value;
}

export function savingsPlanRetirementDeadline(
  plan: Pick<SavingsPlanRequest, "accounts" | "asOfDate">,
) {
  const targetDate = plan.accounts.find(({ id }) => id === RETIREMENT_ACCOUNT_ID)?.targetDate;
  if (!targetDate) return null;

  const { asOfDate } = plan;
  const duration = asOfDate ? calendarDuration(asOfDate, targetDate) : null;
  const timeRemaining = !asOfDate
    ? null
    : asOfDate === targetDate
      ? "Өнөөдөр"
      : duration
        ? `${formatCalendarDuration(duration)} үлдсэн`
        : "Зорилтот хугацаа өнгөрсөн";
  return { age: RETIREMENT_AGE, targetDate, timeRemaining };
}

export function savingsPlanRetirementImpact(raw: unknown): RetirementTransferImpact | undefined {
  const impact = (raw as Partial<SavingsPlan> | null)?.retirementImpact;
  if (!impact || !Number.isFinite(impact.balanceWithoutTransfer) || !Number.isFinite(impact.balanceWithTransfer))
    return undefined;
  if (impact.balanceWithoutTransfer < 0 || impact.balanceWithTransfer < impact.balanceWithoutTransfer)
    return undefined;
  return impact;
}

export function normalizeSavingsGoals(raw: unknown): SavingsGoals {
  const defaults = createSavingsGoals();
  if (!raw || typeof raw !== "object") return defaults;
  const data = raw as Partial<SavingsGoals>;
  const goals: SavingsGoals = {
    retirementName:
      typeof data.retirementName === "string" && data.retirementName.trim()
        ? data.retirementName.trim().slice(0, 80)
        : defaults.retirementName,
    includeRetirement: data.includeRetirement !== false,
    accounts: Array.isArray(data.accounts)
      ? data.accounts
          .filter(
            (a) =>
              a &&
              validId(a.id) &&
              a.id !== RETIREMENT_ACCOUNT_ID &&
              typeof a.name === "string" &&
              a.name.trim() &&
              (a.targetAmount === null ||
                (isSavingsAmount(a.targetAmount) && a.targetAmount > 0)) &&
              isSavingsAmount(a.openingBalance),
          )
          .map((a) => ({
            ...a,
            name: a.name.trim().slice(0, 80),
            priority: parseSavingsPriority(a.priority) ?? DEFAULT_SAVINGS_PRIORITY,
            targetDate: isSavingsDate(a.targetDate) ? a.targetDate : null,
            accountNumber:
              typeof a.accountNumber === "string"
                ? a.accountNumber.slice(0, 100)
                : "",
            archived: a.archived === true,
          }))
      : [],
    transactions: Array.isArray(data.transactions)
      ? [
          ...new Map(
            data.transactions
              .filter(
                (t) =>
                  t &&
                  validId(t.id) &&
                  validId(t.accountId) &&
                  Number.isFinite(t.amount) &&
                  Math.abs(t.amount) <= MAX_SAVINGS_AMOUNT &&
                  t.amount !== 0 &&
                  isSavingsDate(t.date),
              )
              .map((t) => [
                t.id,
                {
                  ...t,
                  note: typeof t.note === "string" ? t.note.slice(0, 240) : "",
                },
              ]),
          ).values(),
        ]
      : [],
    plans: Array.isArray(data.plans)
      ? data.plans.flatMap((p) => {
          try {
            const request = validatePlanRequest(p);
            validateSavingsAllocations(p, request);
            return (
              validId(p.id) &&
              typeof p.createdAt === "string" &&
              Number.isFinite(Date.parse(p.createdAt))
            ) ? [{ ...p, accounts: request.accounts }] : [];
          } catch {
            return [];
          }
        })
      : [],
  };
  const { openingBalance, targetAmount, accountNumber } = emergencyFundAccount(goals);
  return applySavingsAccountDeletions({
    ...goals,
    accounts: [
      // Keep the reserved account in the existing array for older clients.
      { ...DEFAULT_EMERGENCY_FUND, openingBalance, targetAmount, accountNumber },
      ...goals.accounts.filter(({ id }) => id !== EMERGENCY_FUND_ACCOUNT_ID),
    ],
  }, Array.isArray(data.deletedAccountIds) ? data.deletedAccountIds : []);
}

export function savingsAccountBalance(
  account: SavingsAccount,
  transactions: SavingsTransaction[],
): number {
  return savingsMoney(
    account.openingBalance +
      transactions
        .filter((t) => t.accountId === account.id)
        .reduce((sum, t) => sum + t.amount, 0),
  );
}

export function recordSavingsTransaction(
  goals: SavingsGoals,
  transaction: SavingsTransaction,
): SavingsGoals {
  if (goals.transactions.some((t) => t.id === transaction.id)) return goals;
  const amount = savingsMoney(transaction.amount);
  const account = goals.accounts.find(
    (a) => a.id === transaction.accountId && !a.archived,
  );
  if (
    !account ||
    !validId(transaction.id) ||
    !isSavingsDate(transaction.date) ||
    !Number.isFinite(transaction.amount) ||
    amount === 0 ||
    Math.abs(transaction.amount) > MAX_SAVINGS_AMOUNT
  )
    throw new Error("Нягтлан бодох бүртгэл, өдөр, мөнгийг шалгана уу.");
  if (
    savingsMoney(savingsAccountBalance(account, goals.transactions) + amount) <
    0
  )
    throw new Error("Та энэ дансны үлдэгдлээс илүү мөнгө гаргаж чадахгүй.");
  return {
    ...goals,
    transactions: [
      ...goals.transactions,
      {
        ...transaction,
        amount,
        note: transaction.note.slice(0, 240),
      },
    ],
  };
}

export function savingsPlanBudget(
  input: Pick<
    SavingsPlanRequest,
    "income" | "availableCash" | "commitments" | "livingCosts" | "buffer"
  >,
): number {
  return Math.max(
    0,
    savingsMoney(
      Math.min(input.income ?? input.availableCash, input.availableCash) -
        input.commitments -
        input.livingCosts -
        input.buffer,
    ),
  );
}

export function validatePlanRequest(raw: unknown): SavingsPlanRequest {
  if (!raw || typeof raw !== "object")
    throw new Error("Таны зарцуулалтын цикл ашиглагдахгүй байна.");
  const data = raw as SavingsPlanRequest;
  if (
    !validId(data.cycleId) ||
    !isSavingsDate(data.startDate) ||
    !isSavingsDate(data.endDate) ||
    data.endDate < data.startDate
  )
    throw new Error("Одоогийн зарцуулалтын мөчлөгийг эхлүүлнэ үү.");
  if (data.asOfDate !== undefined && !isSavingsDate(data.asOfDate))
    throw new Error("Таны зөвлөмжийн өдөр хүчингүй байна.");
  if (data.income !== null && !isSavingsAmount(data.income))
    throw new Error("Хадгалсан орлогын дүн буруу байна.");
  for (const key of [
    "availableCash",
    "commitments",
    "livingCosts",
    "buffer",
  ] as const) {
    if (!isSavingsAmount(data[key]))
      throw new Error("Таны хадгаламжтай төсвийн хэмжээ хүчин төгөлдөр бус байна.");
  }
  if (
    !Array.isArray(data.accounts) ||
    data.accounts.length === 0 ||
    data.accounts.length > 50 + Number(data.accounts.some((a) => a?.id === EMERGENCY_FUND_ACCOUNT_ID)) ||
    new Set(data.accounts.map((a) => a?.id)).size !== data.accounts.length
  )
    throw new Error("Хуримтлалын төлөвлөгөөнд оруулах дансуудаа шалгана уу.");
  const accounts = data.accounts.map((a): SavingsPlanAccount => {
    if (
      !a ||
      !validId(a.id) ||
      typeof a.name !== "string" ||
      !a.name.trim() ||
      a.name.length > 80 ||
      !isSavingsAmount(a.balance) ||
      (a.remaining !== null && !isSavingsAmount(a.remaining)) ||
      (a.targetDate !== null && !isSavingsDate(a.targetDate))
    )
      throw new Error("Хадгаламжийн дансныхаа мэдээллийг шалгана уу.");
    const account = {
      id: a.id,
      name: a.name,
      balance: a.balance,
      remaining: a.remaining,
      targetDate: a.targetDate,
    };
    if (a.id === RETIREMENT_ACCOUNT_ID) return account;
    if (a.id === EMERGENCY_FUND_ACCOUNT_ID) {
      // Retain a numeric priority so older planner versions can load saved plans.
      return { ...account, targetDate: null, priority: DEFAULT_SAVINGS_PRIORITY };
    }
    const priority = parseSavingsPriority(a.priority);
    if (priority === undefined)
      throw new Error("Хадгаламжийн ач холбогдлыг 1–10 хооронд сонгоно уу.");
    return { ...account, priority };
  });
  // Only aggregate planning fields reach the AI; account numbers and notes stay out.
  return {
    cycleId: data.cycleId,
    startDate: data.startDate,
    endDate: data.endDate,
    ...(data.asOfDate === undefined ? {} : { asOfDate: data.asOfDate }),
    income: data.income === null ? null : savingsMoney(data.income),
    availableCash: savingsMoney(data.availableCash),
    commitments: savingsMoney(data.commitments),
    livingCosts: savingsMoney(data.livingCosts),
    buffer: savingsMoney(data.buffer),
    accounts,
  };
}

export function validateSavingsAllocations(
  raw: unknown,
  input: SavingsPlanRequest,
): { summary: string; allocations: SavingsAllocation[] } {
  if (!raw || typeof raw !== "object")
    throw new Error("Зөвлөмж бүрэн биш байсан. Зүгээр дахин туршаарай.");
  const data = raw as { summary: string; allocations: SavingsAllocation[] };
  if (
    typeof data.summary !== "string" ||
    !data.summary.trim() ||
    data.summary.length > MAX_SAVINGS_PLAN_SUMMARY_LENGTH ||
    !Array.isArray(data.allocations) ||
    data.allocations.length !== input.accounts.length
  )
    throw new Error("Зөвлөмж бүрэн биш байсан. Зүгээр дахин туршаарай.");
  const seen = new Set<string>();
  let totalCents = 0;
  for (const row of data.allocations) {
    const account = input.accounts.find((a) => a.id === row?.accountId);
    if (
      !account ||
      seen.has(row.accountId) ||
      !isSavingsAmount(row.amount) ||
      Math.abs(row.amount * 100 - Math.round(row.amount * 100)) > 0.001 ||
      typeof row.reason !== "string" ||
      !row.reason.trim() ||
      row.reason.length > 1200 ||
      (account.remaining !== null &&
        Math.round(row.amount * 100) > Math.round(account.remaining * 100))
    )
      throw new Error(
        "Зөвлөмж нь хүчин төгөлдөр бус дансны хэмжээтэй байна. Дахин туршаарай.",
      );
    totalCents += Math.round(row.amount * 100);
    seen.add(row.accountId);
  }
  if (totalCents > Math.round(savingsPlanBudget(input) * 100))
    throw new Error(
      "Зөвлөмж нь таны хадгаламжийн төсвөөс хэтэрсэн байна. Дахин туршаарай.",
    );
  return {
    summary: data.summary,
    allocations: data.allocations.map((row) => ({
      accountId: row.accountId,
      amount: savingsMoney(row.amount),
      reason: row.reason,
    })),
  };
}

export function mergeSavingsGoals(args: MergeArgs<SavingsGoals>): SavingsGoals {
  const { base, local, remote } = args;
  const newer = newerSide(args.localUpdatedAt, args.remoteUpdatedAt);
  const localAccounts = new Map(
    local.accounts.map((account) => [account.id, account]),
  );
  const remoteAccounts = new Map(
    remote.accounts.map((account) => [account.id, account]),
  );
  const originalAccounts = new Map(
    base?.accounts.map((account) => [account.id, account]),
  );
  const accounts = mergeById(
    base?.accounts,
    local.accounts,
    remote.accounts,
    newer,
  ).map((account) => {
    const left = localAccounts.get(account.id);
    const right = remoteAccounts.get(account.id);
    const original = originalAccounts.get(account.id);
    if (!left || !right || !original) return account;
    const field = <K extends keyof SavingsAccount>(key: K) =>
      pickScalar(original[key], left[key], right[key], newer);
    return {
      ...account,
      name: field("name"),
      targetAmount: field("targetAmount"),
      priority: field("priority"),
      targetDate: field("targetDate"),
      accountNumber: field("accountNumber"),
      archived: field("archived"),
    };
  });
  return applySavingsAccountDeletions({
    retirementName: pickScalar(
      base?.retirementName,
      local.retirementName,
      remote.retirementName,
      newer,
    ),
    includeRetirement: pickScalar(
      base?.includeRetirement,
      local.includeRetirement,
      remote.includeRetirement,
      newer,
    ),
    accounts,
    transactions: mergeById(
      base?.transactions,
      local.transactions,
      remote.transactions,
      newer,
    ),
    plans: mergeById(base?.plans, local.plans, remote.plans, newer),
  }, [
    ...(base?.deletedAccountIds ?? []),
    ...(local.deletedAccountIds ?? []),
    ...(remote.deletedAccountIds ?? []),
  ]);
}
