import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  getDaysInMonth,
  parseISO,
  startOfDay,
} from 'date-fns'
import type {
  Expense,
  RevenueConfig,
  RevenueEntry,
  SetupMode,
} from '../types'
import { isRecoveryIncome, isSavingsExpense } from '../types'
import {
  absorbedSpend,
  paydayKeep,
  planningAmount,
  resolveSavePercent,
  savingsReserve,
} from './savings'
import { cashSpentInWindow, liveWindowExpenses, totalInRange } from './stats'

/** Inclusive calendar days from `from` through `to`. 0 if `to` is before `from`. */
export function daysInclusive(from: Date, to: Date): number {
  return Math.max(
    0,
    differenceInCalendarDays(startOfDay(to), startOfDay(from)) + 1,
  )
}

/** Clamp payday into a valid day for that month (e.g. 31 → 28/29 in Feb). */
export function dateOnPayday(year: number, monthIndex: number, payday: number): Date {
  const dim = getDaysInMonth(new Date(year, monthIndex, 1))
  const day = Math.min(Math.max(1, payday), dim)
  return startOfDay(new Date(year, monthIndex, day))
}

/** Next payday strictly after `from` (start of day). */
export function nextPaydayAfter(from: Date, payday: number): Date {
  const base = startOfDay(from)
  const thisMonth = dateOnPayday(base.getFullYear(), base.getMonth(), payday)
  if (thisMonth > base) return thisMonth
  const next = addMonths(base, 1)
  return dateOnPayday(next.getFullYear(), next.getMonth(), payday)
}

/**
 * Next bank business day on or after `date` (Mon–Fri).
 * Sat → Monday, Sun → Monday — AdSense on the 22nd posts 23rd/24th
 * when the 22nd is a weekend.
 */
export function nextWeekdayOnOrAfter(date: Date): Date {
  const d = startOfDay(date)
  const day = d.getDay()
  if (day === 6) return addDays(d, 2)
  if (day === 0) return addDays(d, 1)
  return d
}

/**
 * Next AdSense credit after `from`: the 22nd, or the following
 * Monday if that 22nd is a weekend.
 */
export function nextSalaryCreditAfter(from: Date, payday: number): Date {
  return nextWeekdayOnOrAfter(nextPaydayAfter(from, payday))
}

/** Most recent payday on or before `from`. */
export function lastPaydayOnOrBefore(from: Date, payday: number): Date {
  const base = startOfDay(from)
  const thisMonth = dateOnPayday(base.getFullYear(), base.getMonth(), payday)
  if (thisMonth <= base) return thisMonth
  const prev = addMonths(base, -1)
  return dateOnPayday(prev.getFullYear(), prev.getMonth(), payday)
}

export function sortEntriesNewestFirst(entries: RevenueEntry[]): RevenueEntry[] {
  return [...entries].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn))
}

export function latestRevenue(config: RevenueConfig): RevenueEntry | null {
  if (!config.entries.length) return null
  return sortEntriesNewestFirst(config.entries)[0] ?? null
}

export function earliestExpenseDate(expenses: Expense[]): Date | null {
  const spends = expenses.filter((e) => !isSavingsExpense(e))
  if (!spends.length) return null
  const raw = spends.reduce(
    (min, e) => (e.date < min ? e.date : min),
    spends[0]!.date,
  )
  return startOfDay(parseISO(raw))
}

/**
 * Date the current balance must last through.
 * Prefers an explicit `endDate`; falls back to the next payday for old data.
 */
export function resolveEndDate(
  config: RevenueConfig,
  now = new Date(),
): Date | null {
  if (config.endDate) {
    const parsed = parseISO(config.endDate)
    if (!Number.isNaN(parsed.getTime())) return startOfDay(parsed)
  }

  const payday = config.payday
  if (!payday || payday < 1 || payday > 31) return null

  const entry = latestRevenue(config)
  if (entry) {
    return nextPaydayAfter(startOfDay(parseISO(entry.receivedOn)), payday)
  }
  return nextPaydayAfter(startOfDay(now), payday)
}

/**
 * First day whose expenses count against the current balance.
 *
 * Prefer the stored `spendFrom`. If missing (older documents), use the
 * earliest expense so spendings logged before the balance was typed in
 * still count — not the received-on date of the balance entry.
 */
export function resolveSpendFrom(
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
): Date {
  if (config.spendFrom) {
    const parsed = parseISO(config.spendFrom)
    if (!Number.isNaN(parsed.getTime())) return startOfDay(parsed)
  }
  const earliest = earliestExpenseDate(expenses)
  if (earliest) return earliest
  const entry = latestRevenue(config)
  if (entry) return startOfDay(parseISO(entry.receivedOn))
  return startOfDay(now)
}

/**
 * Choose `spendFrom` when saving a new/updated balance.
 * - First setup or still in the same window: keep existing, or the earliest expense.
 * - Previous end date has passed: start fresh from today.
 */
export function pickSpendFromOnSave(
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
): string {
  const today = startOfDay(now)
  const end = resolveEndDate(config, now)
  const periodEnded = Boolean(end && end < today)

  if (!periodEnded && config.spendFrom) {
    return config.spendFrom
  }
  if (periodEnded) {
    return format(today, 'yyyy-MM-dd')
  }

  const earliest = earliestExpenseDate(expenses)
  return format(earliest ?? today, 'yyyy-MM-dd')
}

export type SurvivalStatus =
  | 'no_setup'
  | 'awaiting_balance'
  | 'active'
  | 'daily_only'

export interface SurvivalSnapshot {
  status: SurvivalStatus
  payday: number
  setupMode?: SetupMode
  /** Latest balance entry if any */
  entry: RevenueEntry | null
  cycleStart: Date | null
  /** Inclusive last day the money must last. */
  endDate: Date | null
  /** @deprecated alias of endDate — kept so older call sites still type-check during edits */
  nextPayday: Date | null
  /** Full days in this window (spendFrom → endDate, inclusive). */
  cycleDays: number
  /**
   * Days from today through the end date (money must last this many days).
   * At least 1 while active.
   */
  daysLeft: number
  /** Current-balance pot (formerly "revenue"). */
  balance: number
  /** @deprecated alias of balance */
  revenue: number
  /** Budget progress has a floor of zero. */
  spentThisCycle: number
  /** Signed spending after recovery credits, used to plan later spending. */
  netSpentThisCycle: number
  remaining: number
  /**
   * Live allowance: remaining ÷ daysLeft.
   * “You have at least X/day to survive until the end date.”
   */
  dailySurvival: number
  /** Even split of the spendable pot: spendable ÷ cycleDays. */
  baselineDaily: number
  /** True when the end date has passed and no new balance was logged. */
  awaitingBalance: boolean
  /** @deprecated alias of awaitingBalance */
  awaitingRevenue: boolean
  saveThisMonth: boolean
  savePercent: number
  /** Percent of the recorded balance reserved for savings. */
  savingsReserved: number
  /**
   * Planning pot: balance after savings, self-tax, and payday keep.
   * Remaining / leftover / daily math uses this.
   */
  spendable: number
  /** Cash to still have on the account at the end date. */
  paydayKeep: number
}

function emptySnapshot(
  config: RevenueConfig,
  now: Date,
  extras: Partial<SurvivalSnapshot> = {},
): SurvivalSnapshot {
  const resolvedEnd =
    extras.endDate !== undefined ? extras.endDate : resolveEndDate(config, now)
  const balance = extras.balance ?? extras.revenue ?? 0
  const netSpentThisCycle = extras.netSpentThisCycle ?? 0
  const awaiting = extras.awaitingBalance ?? extras.awaitingRevenue ?? false
  const saveThisMonth = extras.saveThisMonth ?? Boolean(config.saveThisMonth)
  const savePercent = extras.savePercent ?? resolveSavePercent(config)
  const keep = extras.paydayKeep ?? paydayKeep(config)
  const savingsReserved =
    extras.savingsReserved ?? savingsReserve(balance, { saveThisMonth, savePercent })
  const spendable =
    extras.spendable ??
    planningAmount(balance, {
      saveThisMonth,
      savePercent,
      selfTaxDeducted: config.selfTaxDeducted,
      paydayKeep: keep,
    })
  return {
    status: extras.status ?? 'no_setup',
    payday: extras.payday ?? config.payday,
    setupMode: extras.setupMode ?? config.setupMode,
    entry: extras.entry ?? null,
    cycleStart: extras.cycleStart ?? null,
    endDate: resolvedEnd,
    nextPayday: extras.nextPayday !== undefined ? extras.nextPayday : resolvedEnd,
    cycleDays: extras.cycleDays ?? 0,
    daysLeft: extras.daysLeft ?? 0,
    balance,
    revenue: extras.revenue ?? balance,
    spentThisCycle: Math.max(0, netSpentThisCycle),
    netSpentThisCycle,
    remaining: extras.remaining ?? 0,
    dailySurvival: extras.dailySurvival ?? 0,
    baselineDaily: extras.baselineDaily ?? 0,
    awaitingBalance: awaiting,
    awaitingRevenue: extras.awaitingRevenue ?? awaiting,
    saveThisMonth,
    savePercent,
    savingsReserved,
    spendable,
    paydayKeep: keep,
  }
}

/**
 * Survival budget from today through the end date.
 *
 * - Set a current balance + end date → active until that date.
 * - Spendings from `spendFrom` (or the earliest expense) count, including
 *   ones logged before the balance was saved.
 * - After the end date, status becomes `awaiting_balance`.
 */
function heldBillReserve(options?: { billReserve?: number }): number {
  const reserve = options?.billReserve
  return typeof reserve === 'number' && Number.isFinite(reserve) && reserve > 0
    ? Math.round(reserve)
    : 0
}

export function survivalSnapshot(
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
  options?: { billReserve?: number },
): SurvivalSnapshot {
  const today = startOfDay(now)
  const setupMode =
    config.setupMode ?? (config.entries.length > 0 ? 'balance' : undefined)
  const entry = latestRevenue(config)
  const endDate = resolveEndDate(config, now)

  if (setupMode === 'daily_default' && !entry) {
    return emptySnapshot(config, now, {
      status: 'daily_only',
      setupMode: 'daily_default',
    })
  }

  if (!entry) {
    return emptySnapshot(config, now, {
      status: 'no_setup',
      setupMode,
    })
  }

  if (!endDate) {
    return emptySnapshot(config, now, {
      status: 'no_setup',
      setupMode: setupMode ?? 'balance',
      entry,
      balance: entry.amount,
      revenue: entry.amount,
    })
  }

  if (endDate < today) {
    const spendFrom = resolveSpendFrom(config, expenses, now)
    const netSpentThisCycle = totalInRange(
      liveWindowExpenses(expenses, config),
      spendFrom,
      endDate,
    )
    const spendable = Math.max(
      0,
      planningAmount(entry.amount, config) - absorbedSpend(config) - heldBillReserve(options),
    )
    return emptySnapshot(config, now, {
      status: 'awaiting_balance',
      setupMode: 'balance',
      entry,
      cycleStart: spendFrom,
      endDate,
      nextPayday: endDate,
      cycleDays: Math.max(1, daysInclusive(spendFrom, endDate)),
      daysLeft: 0,
      balance: entry.amount,
      revenue: entry.amount,
      netSpentThisCycle,
      remaining: spendable - cashSpentInWindow(expenses, config, spendFrom, endDate),
      awaitingBalance: true,
      awaitingRevenue: true,
      spendable,
      savingsReserved: savingsReserve(entry.amount, config),
    })
  }

  const spendFrom = resolveSpendFrom(config, expenses, now)
  const daysLeft = Math.max(1, daysInclusive(today, endDate))
  const cycleDays = Math.max(1, daysInclusive(spendFrom, endDate))
  const windowExpenses = liveWindowExpenses(expenses, config)
  const netSpentThisCycle = totalInRange(windowExpenses, spendFrom, today)
  const spendable = Math.max(
    0,
    planningAmount(entry.amount, config) - absorbedSpend(config) - heldBillReserve(options),
  )
  const cashSpent = cashSpentInWindow(expenses, config, spendFrom, today)
  const remaining = spendable - cashSpent
  const dailySurvival = remaining / daysLeft
  // Bank reconciliation builds the gross pot from remaining cash plus past debits.
  // Remove the reimbursed portion of those debits from the plan and keep any surplus in cash.
  const recoveryIncome = -totalInRange(windowExpenses.filter(isRecoveryIncome), spendFrom, today)
  const reimbursedCash = Math.min(recoveryIncome, Math.max(0, cashSpent))
  const baselineDaily = Math.max(0, spendable - reimbursedCash) / cycleDays
  const saveThisMonth = Boolean(config.saveThisMonth)
  const savePercent = resolveSavePercent(config)
  const reserved = savingsReserve(entry.amount, config)

  return {
    status: 'active',
    payday: config.payday,
    setupMode: 'balance',
    entry,
    cycleStart: spendFrom,
    endDate,
    nextPayday: endDate,
    cycleDays,
    daysLeft,
    balance: entry.amount,
    revenue: entry.amount,
    spentThisCycle: Math.max(0, netSpentThisCycle),
    netSpentThisCycle,
    remaining,
    dailySurvival,
    baselineDaily,
    awaitingBalance: false,
    awaitingRevenue: false,
    saveThisMonth,
    savePercent,
    savingsReserved: reserved,
    spendable,
    paydayKeep: paydayKeep(config),
  }
}

/**
 * Hard daily limit from the planning pot (balance minus savings, self-tax,
 * and payday keep) after existing spendings in the window.
 */
export function recalculateHardLimit(
  amount: number,
  endDate: string,
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
): number {
  const today = startOfDay(now)
  const from = resolveSpendFrom(config, expenses, today)
  const spent = cashSpentInWindow(expenses, config, from, today)
  const spendable = Math.max(0, planningAmount(amount, config) - absorbedSpend(config))
  const remaining = spendable - spent
  const pot = remaining > 0 ? remaining : spendable > 0 ? spendable : amount
  return hardLimitFromBalance(pot, endDate, today)
}

export function formatPaydayLabel(payday: number): string {
  const n = payday
  const suffix =
    n % 10 === 1 && n !== 11
      ? 'st'
      : n % 10 === 2 && n !== 12
        ? 'nd'
        : n % 10 === 3 && n !== 13
          ? 'rd'
          : 'th'
  return `${n}${suffix}`
}

export function defaultReceivedOn(payday: number, now = new Date()): string {
  const last = lastPaydayOnOrBefore(now, payday)
  return format(last, 'yyyy-MM-dd')
}

export function suggestReceivedDate(
  _config: RevenueConfig,
  now = new Date(),
): string {
  return format(startOfDay(now), 'yyyy-MM-dd')
}

export function withPayday(config: RevenueConfig, payday: number): RevenueConfig {
  return { ...config, payday: Math.min(31, Math.max(1, Math.round(payday))) }
}

export function withEndDate(config: RevenueConfig, endDate: string): RevenueConfig {
  return { ...config, endDate }
}

export function withNewRevenueEntry(
  config: RevenueConfig,
  input: { amount: number; receivedOn: string; income?: number },
): RevenueConfig {
  const { income } = input
  const entry: RevenueEntry = {
    id: crypto.randomUUID(),
    amount: input.amount,
    receivedOn: input.receivedOn,
    createdAt: new Date().toISOString(),
    ...(income !== undefined && Number.isFinite(income) && income >= 0
      ? { income: Math.round(income * 100) / 100 }
      : {}),
  }
  // Replace any entry on the same received date; keep history otherwise
  const rest = config.entries.filter((e) => e.receivedOn !== input.receivedOn)
  return {
    ...config,
    entries: [entry, ...rest],
  }
}

/**
 * Hard daily limit: pot ÷ remaining days (today through end date, inclusive).
 */
export function hardLimitFromBalance(
  amount: number,
  endDate: string,
  now = new Date(),
): number {
  if (amount <= 0) return 0
  const end = startOfDay(parseISO(endDate))
  const days = daysInclusive(startOfDay(now), end)
  if (days <= 0) return 0
  return Math.max(1, Math.round(amount / days))
}

/** @deprecated use hardLimitFromBalance — kept for older call sites */
export function hardLimitFromRevenue(
  amount: number,
  receivedOn: string,
  payday: number,
): number {
  if (amount <= 0 || payday < 1) return 0
  const start = startOfDay(parseISO(receivedOn))
  const next = nextPaydayAfter(start, payday)
  const cycleDays = Math.max(1, differenceInCalendarDays(next, start))
  return Math.max(1, Math.round(amount / cycleDays))
}
