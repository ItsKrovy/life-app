import { planningOffset } from './bank-switch'
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  getDaysInMonth,
  isSameDay,
  parseISO,
  startOfDay,
} from 'date-fns'
import type {
  BankTransaction,
  Expense,
  RevenueConfig,
  RevenueEntry,
  SetupMode,
} from '../types'
import { DEFAULT_PAYDAY, isRecoveryIncome, isSavingsExpense, usesDifferentSource } from '../types'
import { ledgerBalanceOn, compareBankTransactions, isLoanDisbursement, type BankHistory } from './bank-ledger'
import {
  absorbedSpend,
  paydayKeep,
  planningAmount,
  resolveSavePercent,
  savingsReserve,
} from './savings'
import { cashAfterBankSms, cashSpentInWindow, cycleCashFlow, liveWindowExpenses, totalInRange } from './stats'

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
  const spends = expenses.filter((e) => !isSavingsExpense(e) && !usesDifferentSource(e))
  if (!spends.length) return null
  const raw = spends.reduce(
    (min, e) => (e.date < min ? e.date : min),
    spends[0]!.date,
  )
  return startOfDay(parseISO(raw))
}

/** A saved payday starts the next cycle. Other end dates include that day. */
function lastSpendingDay(end: Date, payday: number): Date {
  if (!Number.isFinite(payday) || payday < 1 || payday > 31) return end
  const nominal = lastPaydayOnOrBefore(end, payday)
  return isSameDay(end, nominal) || isSameDay(end, nextWeekdayOnOrAfter(nominal))
    ? addDays(end, -1)
    : end
}

/** The saved end date, or the next payday for older documents. */
function resolveCycleBoundary(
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

/** The final spending day, inclusive. */
export function resolveEndDate(config: RevenueConfig, now = new Date()): Date | null {
  const boundary = resolveCycleBoundary(config, now)
  return boundary && lastSpendingDay(boundary, config.payday)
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
  /** Income receipt that raised the opening balance of the live budget. */
  budgetReset?: BankTransaction
  /** Inclusive last day the money must last. */
  endDate: Date | null
  /** Payday boundary, or the selected end date for a custom window. */
  nextPayday: Date | null
  /** Full days in this window (spendFrom → endDate, inclusive). */
  cycleDays: number
  /**
   * Days from today through the end date (money must last this many days).
   * At least 1 while active.
   */
  daysLeft: number
  /** Opening amount for pace tracking, including any income reset. */
  balance: number
  /** @deprecated alias of balance */
  revenue: number
  /** Spending for pace tracking after an income reset. */
  spentThisCycle: number
  /** Active cycle cash usage, independent of automatic pace resets. */
  usage?: ReturnType<typeof cycleCashFlow>['usage']
  /** Signed spending after recovery credits, used to plan later spending. */
  netSpentThisCycle: number
  /** Present only when an SMS supplies the active cash balance. */
  bankAdjustments?: { manual: number; bills: number }
  remaining: number
  /**
   * Live allowance: remaining ÷ daysLeft.
   * “You have at least X/day to survive until the end date.”
   */
  dailySurvival: number
  /** Exact daily plan, from the window opening through the last spending day. */
  baselineDaily: number
  planBasis?: { amount: number; days: number }
  /** True when the end date has passed and no new balance was logged. */
  awaitingBalance: boolean
  /** @deprecated alias of awaitingBalance */
  awaitingRevenue: boolean
  saveThisMonth: boolean
  savePercent: number
  /** Percent of the recorded balance reserved for savings. */
  savingsReserved: number
  /** Legacy planning budget, adjusted for reserves and income resets. */
  spendable: number
  /** Cash to still have on the account at the end date. */
  paydayKeep: number
}

/** Keep fractional allowances in recovery math so an exact boundary stays funded. */
export function dailyPlanLimit(baselineDaily: number, currency: string): number {
  const plan = Math.max(0, baselineDaily)
  return currency.toUpperCase() === 'MNT' ? Math.floor(plan) : plan
}

export function currentDailyLimit(
  survival: Pick<SurvivalSnapshot, 'status' | 'baselineDaily' | 'remaining'>,
  defaultLimit = 0,
  currency = 'MNT',
): number {
  if (survival.status === 'awaiting_balance') return 0
  if (survival.status !== 'active') return Math.max(0, defaultLimit)
  if (survival.remaining <= 0) return 0
  return dailyPlanLimit(survival.baselineDaily, currency)
}

function emptySnapshot(
  config: RevenueConfig,
  extras: Partial<SurvivalSnapshot> & Pick<SurvivalSnapshot, 'endDate' | 'nextPayday'>,
): SurvivalSnapshot {
  const balance = extras.balance ?? extras.revenue ?? 0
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
    budgetReset: extras.budgetReset,
    endDate: extras.endDate,
    nextPayday: extras.nextPayday,
    cycleDays: extras.cycleDays ?? 0,
    daysLeft: extras.daysLeft ?? 0,
    balance,
    revenue: extras.revenue ?? balance,
    spentThisCycle: extras.spentThisCycle ?? 0,
    netSpentThisCycle: extras.netSpentThisCycle ?? 0,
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

function heldBillReserve(options?: { billReserve?: number }): number {
  const reserve = options?.billReserve
  return typeof reserve === 'number' && Number.isFinite(reserve) && reserve > 0
    ? Math.round(reserve)
    : 0
}

/** The receipt that opens an automatic cycle belongs to that cycle. */
export function belongsToCycle(entry: RevenueEntry, date: string, occurredAt: string): boolean {
  if (date !== entry.receivedOn) return date > entry.receivedOn
  const openedAt = Date.parse(entry.createdAt)
  return !Number.isFinite(openedAt) || Date.parse(occurredAt) >= openedAt
}

function incomeBudgetReset(
  entry: RevenueEntry,
  config: RevenueConfig,
  expenses: Expense[],
  start: Date,
  end: Date,
  bankTransactions?: BankTransaction[],
  refundLinks?: BankHistory['bankRefundLinks'],
): BankTransaction | undefined {
  if (!bankTransactions?.length || !Number.isFinite(start.getTime())) return undefined
  const from = format(start, 'yyyy-MM-dd')
  const through = format(end, 'yyyy-MM-dd')
  const openedAt = new Date(entry.createdAt)
  const hasOpeningTime = Math.abs(differenceInCalendarDays(openedAt, parseISO(entry.receivedOn))) <= 1
  const receipts = bankTransactions.filter((row) => row.date >= from && row.date <= through &&
    (!hasOpeningTime || row.date > entry.receivedOn || Date.parse(row.occurredAt) >= openedAt.getTime()) &&
    (!config.countSpendAfter || row.occurredAt > config.countSpendAfter))
    .sort(compareBankTransactions)
  const first = receipts[0]
  if (!first) return undefined

  let opening = !config.countSpendAfter && Number.isFinite(entry.openingBalance) ? entry.openingBalance : undefined
  if (opening === undefined) {
    // Older cycles only stored the reconciled pot. Reconstruct the cash before
    // the first receipt, including any earlier manually recorded outflow.
    const manual = expenses.filter((e) => !e.smsKey &&
      (e.date < first.date || (e.date === first.date && e.createdAt <= first.occurredAt)))
    const manualOutflow = cashSpentInWindow(manual, config, start, parseISO(first.date))
    opening = first.balance + (first.direction === 'expense' ? first.amount : -first.amount) + manualOutflow
  }

  let reset: BankTransaction | undefined
  const refunds = new Set(refundLinks?.map(link => link.creditId))
  for (const receipt of receipts) {
    if (receipt.direction === 'income' && !refunds.has(receipt.id) && !isLoanDisbursement(receipt.note) &&
      Math.round(receipt.balance * 100) > Math.round(opening * 100)) {
      reset = receipt
      opening = receipt.balance
    }
  }
  return reset
}

/** The recorded balance covers spending through the final spending day. */
export function survivalSnapshot(
  config: RevenueConfig,
  expenses: Expense[],
  now = new Date(),
  options?: BankHistory & { billReserve?: number },
): SurvivalSnapshot {
  const today = startOfDay(now)
  const setupMode =
    config.setupMode ?? (config.entries.length > 0 ? 'balance' : undefined)
  const entry = latestRevenue(config)
  const nextPayday = resolveCycleBoundary(config, now)
  const endDate = nextPayday && lastSpendingDay(nextPayday, config.payday)
  const dates = { endDate, nextPayday }

  if (setupMode === 'daily_default' && !entry) {
    return emptySnapshot(config, {
      ...dates,
      status: 'daily_only',
      setupMode: 'daily_default',
    })
  }

  if (!entry) {
    return emptySnapshot(config, {
      ...dates,
      status: 'no_setup',
      setupMode,
    })
  }

  if (!endDate) {
    return emptySnapshot(config, {
      ...dates,
      status: 'no_setup',
      setupMode: setupMode ?? 'balance',
      entry,
      balance: entry.amount,
      revenue: entry.amount,
    })
  }

  const spendFrom = resolveSpendFrom(config, expenses, now)
  const cycleDays = daysInclusive(spendFrom, endDate)
  const through = endDate < today ? endDate : today
  const bankTransactions = options?.bankSwitch?.status === 'completed'
    ? options.bankTransactions?.map(row => {
        const offset = planningOffset(options.bankSwitch, entry.id, row.occurredAt)
        return offset ? { ...row, balance: Math.round((row.balance - offset) * 100) / 100 } : row
      })
    : options?.bankTransactions
  const budgetReset = incomeBudgetReset(entry, config, expenses, spendFrom, through, bankTransactions, options?.bankRefundLinks)
  const budgetStart = budgetReset ? parseISO(budgetReset.date) : spendFrom
  const windowExpenses = liveWindowExpenses(expenses, config, budgetReset, bankTransactions)
  const netSpentThisCycle = through >= budgetStart ? totalInRange(windowExpenses, budgetStart, through) : 0
  const spentThisCycle = Math.max(0, netSpentThisCycle)
  const billReserve = heldBillReserve(options)
  // Read the same receipt as the balance card, including cycles saved before
  // debit reconciliation allowed increases. Never apply a previous cycle's
  // carried balance over a newer manual opening, even on the same day.
  const latest = options && ledgerBalanceOn(options, format(through, 'yyyy-MM-dd'))
  const bank = latest && belongsToCycle(entry, latest.observedOn, latest.observedAt) ? latest : null
  // Reconstructing the plan adds purchases back to the bank balance. Once the
  // bank has returned a purchase, adding it back again would inflate the plan.
  let planExpenses = expenses
  if (bank && options?.bankRefundLinks?.length) {
    const returned = new Map(options.bankRefundLinks.map(link => [link.creditId, link.id]))
    const debits = new Set(bankTransactions?.filter(row => row.date <= bank.observedOn && returned.has(row.id))
      .map(row => returned.get(row.id)!))
    planExpenses = expenses.filter(row => !row.smsKey || !debits.has(row.smsKey))
  }
  const cashSpent = through >= spendFrom ? cashSpentInWindow(planExpenses, config, spendFrom, through) : 0
  const keep = paydayKeep(config)
  // Savings transfers, earlier debits and absorbed spend are already in the SMS.
  const offset = bank ? planningOffset(options?.bankSwitch, entry.id, bank.observedAt) : 0
  const cash = bank ? cashAfterBankSms(expenses, { ...bank, balance: bank.balance - offset }, through) : undefined
  const remaining = cash === undefined
    ? Math.max(0, planningAmount(entry.amount, config) - absorbedSpend(config) - billReserve) - cashSpent
    : Math.round((cash - keep - billReserve) * 100) / 100
  const balance = budgetReset?.balance ?? entry.amount
  const spendable = Math.max(0, budgetReset ? balance - keep - billReserve : remaining + cashSpent)

  if (endDate < today) {
    return emptySnapshot(config, {
      status: 'awaiting_balance',
      setupMode: 'balance',
      entry,
      cycleStart: spendFrom,
      budgetReset,
      ...dates,
      cycleDays,
      daysLeft: 0,
      balance,
      revenue: balance,
      spentThisCycle,
      netSpentThisCycle,
      remaining,
      awaitingBalance: true,
      awaitingRevenue: true,
      spendable,
      savingsReserved: savingsReserve(entry.amount, config),
    })
  }

  const daysLeft = Math.max(1, daysInclusive(today, endDate))
  const dailySurvival = remaining / daysLeft
  const { usage, planTransfers } = cycleCashFlow(
    expenses, spendFrom, through, config.countSpendAfter, remaining, bankTransactions, budgetReset,
  )
  // Transfers reduce the opening plan once. The cash balance already reflects them.
  // Reimbursements can offset the other debits only, never a transfer a second time.
  const recoveryIncome = -totalInRange(windowExpenses.filter(isRecoveryIncome), budgetStart, today)
  const reimbursedCash = budgetReset ? 0 : Math.min(recoveryIncome, Math.max(0, cashSpent - planTransfers))
  const baselinePot = Math.max(0, Math.round((spendable - planTransfers - reimbursedCash) * 100) / 100)
  const planDays = Math.max(1, daysInclusive(budgetStart, endDate))
  const saveThisMonth = Boolean(config.saveThisMonth)
  const savePercent = resolveSavePercent(config)
  const reserved = savingsReserve(entry.amount, config)

  return {
    status: 'active',
    payday: config.payday,
    setupMode: 'balance',
    entry,
    cycleStart: spendFrom,
    budgetReset,
    endDate,
    nextPayday,
    cycleDays,
    daysLeft,
    balance,
    revenue: balance,
    spentThisCycle,
    usage,
    netSpentThisCycle,
    bankAdjustments: cash !== undefined && bank
      ? { manual: Math.round((cash - bank.balance + offset) * 100) / 100, bills: billReserve } : undefined,
    remaining,
    dailySurvival,
    baselineDaily: baselinePot / planDays,
    planBasis: { amount: baselinePot, days: planDays },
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
  return hardLimitFromBalance(pot, endDate, today, config.payday)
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
  input: { amount: number; receivedOn: string; createdAt: string; openingBalance?: number; income?: number },
): RevenueConfig {
  const { income } = input
  const entry: RevenueEntry = {
    id: crypto.randomUUID(),
    amount: input.amount,
    openingBalance: input.openingBalance ?? input.amount,
    receivedOn: input.receivedOn,
    createdAt: input.createdAt,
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
 * Hard daily limit: pot ÷ remaining spending days, including today.
 */
export function hardLimitFromBalance(
  amount: number,
  endDate: string,
  now = new Date(),
  payday = DEFAULT_PAYDAY,
): number {
  if (amount <= 0) return 0
  const end = startOfDay(parseISO(endDate))
  if (!Number.isFinite(end.getTime())) return 0
  const days = daysInclusive(now, lastSpendingDay(end, payday))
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
