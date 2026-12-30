import {
  addDays,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isWithinInterval,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from 'date-fns'
import { compareBankTransactions } from './bank-ledger'
import {
  isRefundedExpense,
  isRecoveryIncome,
  isReservedExpense,
  isLoanPaymentExpense,
  isSavingsExpense,
  isSelfTaxExpense,
  usesDifferentSource,
  type BankTransaction,
  type DailyBankBalance,
  type CategoryId,
  type Expense,
} from '../types'

function isSpendingDebit(e: Expense): boolean {
  return !isRecoveryIncome(e) && !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e)
}

/** Transfers and loan payments stay in history but never use spending limits. */
export function spendingExpenses(expenses: Expense[]): Expense[] {
  return [
    ...expenses.filter(e => isSpendingDebit(e) && !isRefundedExpense(e) && (!e.bet || e.bet.status === 'lost')),
    // Keep persisted receipts positive; project income as a credit only in spend math.
    ...expenses.filter(isRecoveryIncome).map((e) => ({ ...e, amount: -Math.abs(e.amount) })),
  ]
}

function allocatedDebit(e: Expense): number {
  const amount = e.financeAllocation?.countedCashAmount
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : 0
}

/** Original cash debits remain until the bank reports the returned money. */
function cashExpenses(expenses: Expense[]): Expense[] {
  return expenses.flatMap((e) => {
    if (usesDifferentSource(e)) return []
    // A linked payment retains its original cash debit for reconciliation only.
    const counted = allocatedDebit(e)
    if (counted) return [{ ...e, amount: counted }]
    return isSpendingDebit(e) ? [e] : []
  })
}

/**
 * Manually recorded returned cash. Legacy refund marks have no cash credit.
 * Credits carry across planning-window resets; they are absorbed separately
 * from purchase debits when resetting, so editing/undoing a receipt still works.
 */
export function refundCreditsThrough(expenses: Expense[], end: Date): number {
  const through = format(end, 'yyyy-MM-dd')
  return sum(expenses.filter((e) => !usesDifferentSource(e) && isRefundedExpense(e) &&
    typeof e.refundAmount === 'number' && Number.isFinite(e.refundAmount) && e.refundAmount > 0 &&
    e.refundReceivedOn && e.refundReceivedOn <= through,
  ).map((e) => e.refundAmount!))
}

/** Original cash debits minus manually received refunds, counted once. */
export function cashSpentInWindow(
  expenses: Expense[],
  config: { spendFrom?: string; countSpendAfter?: string },
  start: Date,
  end: Date,
): number {
  return sum(cashExpenses(expenses).filter((e) => {
    if (config.spendFrom && e.date < config.spendFrom) return false
    if (config.countSpendAfter && (!e.createdAt || e.createdAt <= config.countSpendAfter)) return false
    return isWithinInterval(parseISO(e.date), { start, end })
  }).map((e) => e.amount)) - refundCreditsThrough(expenses, end)
}

/** The bank already includes every SMS movement and all earlier cash activity.
 * A window reset changes pace tracking only. A refund has its own receipt date,
 * independent of the original purchase (which may itself be linked to an SMS).
 */
export function cashAfterBankSms(expenses: Expense[], bank: DailyBankBalance, through: Date): number {
  const end = format(through, 'yyyy-MM-dd')
  const observedAt = Date.parse(bank.observedAt)
  const after = (date: string, at?: string) => date <= end && (date > bank.observedOn ||
    (date === bank.observedOn && !!at && Date.parse(at) > observedAt))
  const manual = expenses.filter(e => !e.smsKey && after(e.date, e.createdAt))
  const debits = sum(cashExpenses(manual).map(e => e.amount))
  const transfers = sum(manual.filter(e => !usesDifferentSource(e) && isSavingsExpense(e) && !e.revenueEntryId &&
    !e.financeAllocation?.countedCashAmount).map(e => e.amount))
  const refunds = refundCreditsThrough(expenses.filter(e => e.refundReceivedOn &&
    after(e.refundReceivedOn, e.refundedAt ?? e.refundUpdatedAt)), through)
  return Math.round((bank.balance - debits - transfers + refunds) * 100) / 100
}

/** Cash that counts against the daily spending limit. Essential bill charges do not. */
export function limitExpenses(expenses: Expense[]): Expense[] {
  return spendingExpenses(expenses).filter((e) => !isReservedExpense(e) && !usesDifferentSource(e))
}

function afterBudgetReset(e: Expense, receipt: BankTransaction | undefined, reset: BankTransaction): boolean {
  if (receipt) return compareBankTransactions(receipt, reset) > 0
  return e.date > reset.date || (e.date === reset.date && e.createdAt > reset.occurredAt)
}

/**
 * Cash usage runs from the cycle opening or explicit window reset. An incoming
 * credit may restart pace tracking, but cannot erase a payment already made.
 * The reconciled balance already includes inflows, so never add them again.
 */
export function cycleCashFlow(
  expenses: Expense[], start: Date, through: Date, countSpendAfter: string | undefined,
  remaining: number, transactions?: BankTransaction[], budgetReset?: BankTransaction,
) {
  const from = format(start, 'yyyy-MM-dd')
  const end = format(through, 'yyyy-MM-dd')
  const receipts = new Map<string, BankTransaction>()
  for (const receipt of transactions ?? []) {
    if (receipt.direction === 'expense' && receipt.date >= from) receipts.set(receipt.id, receipt)
  }
  const rows = expenses.filter(e => {
    if (usesDifferentSource(e)) return false
    // A savings reservation can be linked to a debit after the window was reset.
    const posted = e.revenueEntryId && e.smsKey ? receipts.get(e.smsKey) : undefined
    const date = posted?.date ?? e.date
    return date >= from && date <= end && (!countSpendAfter || (posted?.occurredAt ?? e.createdAt) > countSpendAfter)
  })
  const cents = (amount: number) => Math.round(amount * 100)
  const spent = Math.max(0, sum(limitExpenses(rows).map(e => cents(e.amount))))
  let savings = 0
  let loanPayments = 0
  let bills = 0
  let planTransfers = 0
  for (const row of rows) {
    const receipt = row.smsKey ? receipts.get(row.smsKey) : undefined
    const amount = cents(receipt?.amount ?? row.amount)
    if (isLoanPaymentExpense(row)) {
      loanPayments += amount
    } else if (isReservedExpense(row)) {
      bills += amount
      continue
    } else if (isSavingsExpense(row) && (!row.revenueEntryId || row.smsKey)) {
      // An automatic savings reservation has not moved cash until linked to a debit.
      savings += amount
    } else {
      continue
    }

    // Reconciliation adds back only the original debit of a reclassified purchase.
    // A reset instead starts at a bank receipt, before all later transfers.
    if (!budgetReset) planTransfers += cents(allocatedDebit(row))
    else if (afterBudgetReset(row, receipt, budgetReset)) planTransfers += amount
  }
  const used = spent + savings + loanPayments + bills
  const total = used + Math.max(0, cents(remaining))
  return {
    planTransfers: planTransfers / 100,
    usage: {
      spent: spent / 100, savings: savings / 100, loanPayments: loanPayments / 100, bills: bills / 100,
      used: used / 100, total: total / 100, percent: total > 0 ? Math.round(100 * used / total) : null,
    },
  }
}

/**
 * Spend that counts against the live window (spendFrom + optional reset cut).
 * History still keeps the older rows — leftover / recovery just ignore them.
 */
export function liveWindowExpenses(
  expenses: Expense[],
  config?: { spendFrom?: string; countSpendAfter?: string } | null,
  budgetReset?: BankTransaction,
  bankTransactions?: BankTransaction[],
): Expense[] {
  const from = config?.spendFrom
  const after = config?.countSpendAfter
  const receipts = budgetReset && new Map(bankTransactions?.map((row) => [row.id, row]))
  return limitExpenses(expenses).filter((e) => {
    if (from && e.date < from) return false
    if (after && (!e.createdAt || e.createdAt <= after)) return false
    if (!budgetReset) return true
    if (e.date < budgetReset.date) return false
    const receipt = e.smsKey ? receipts?.get(e.smsKey) : undefined
    return afterBudgetReset(e, receipt, budgetReset)
  })
}

export function sum(amounts: number[]): number {
  return amounts.reduce((a, b) => a + b, 0)
}

export function expensesOnDate(expenses: Expense[], date: Date): Expense[] {
  return spendingExpenses(expenses).filter((e) =>
    !isRecoveryIncome(e) && isSameDay(parseISO(e.date), date),
  )
}

export function totalOnDate(expenses: Expense[], date: Date): number {
  return Math.max(0, sum(
    limitExpenses(expenses)
      .filter((e) => isSameDay(parseISO(e.date), date))
      .map((e) => e.amount),
  ))
}

export function totalInRange(
  expenses: Expense[],
  start: Date,
  end: Date,
): number {
  return sum(
    spendingExpenses(expenses)
      .filter((e) => {
        const d = parseISO(e.date)
        return isWithinInterval(d, { start: startOfDay(start), end })
      })
      .map((e) => e.amount),
  )
}

export function thisWeekTotal(expenses: Expense[], now = new Date()): number {
  const start = startOfWeek(now, { weekStartsOn: 1 })
  const end = endOfWeek(now, { weekStartsOn: 1 })
  return totalInRange(expenses, start, end)
}

export function thisMonthTotal(expenses: Expense[], now = new Date()): number {
  return totalInRange(expenses, startOfMonth(now), endOfMonth(now))
}

export function lastMonthTotal(expenses: Expense[], now = new Date()): number {
  const prev = subMonths(now, 1)
  return totalInRange(expenses, startOfMonth(prev), endOfMonth(prev))
}

/**
 * Daily-limit spending average including zero-spend days; essential bills stay out.
 * Example: spent 50k day 1, 0 day 2 → average 25k.
 */
export function dailyAverage(
  expenses: Expense[],
  options?: { lastDays?: number; onlyDaysWithSpend?: boolean },
  now = new Date(),
): number {
  const lastDays = options?.lastDays ?? 30
  const start = startOfDay(subDays(now, lastDays - 1))
  const days = eachDayOfInterval({ start, end: startOfDay(now) })

  if (options?.onlyDaysWithSpend) {
    const spentDays = days
      .map((d) => totalOnDate(expenses, d))
      .filter((t) => t > 0)
    if (spentDays.length === 0) return 0
    return sum(spentDays) / spentDays.length
  }

  const total = totalInRange(limitExpenses(expenses), start, now)
  return total / lastDays
}

export interface PaceSnapshot {
  /** First expense date (or null if empty). */
  start: Date | null
  end: Date
  /** Calendar days from first log through today (includes zero-spend days). */
  days: number
  total: number
  /** total / days — zero-spend days pull this down. */
  average: number
  /** Allowed total so far if you hit the daily limit every day. */
  allowed: number
  /** total - allowed (positive = over budget pace). */
  overBudget: number
}

/**
 * Pace from the first expense date through today.
 * Zero-spend days count and lower the average.
 */
export interface SpendBuffer {
  /** Unused planned spend so far. 0 if on/over pace. */
  amount: number
  /** Planned spend through today in this window. */
  expected: number
  spent: number
  daysElapsed: number
  /** Leftover stacking rate: min(even-split, hard daily cap) when a cap is set. */
  dailyPlan: number
  /** Shortfall in cash needed for planned days after today, independent of spend labels. */
  cashDeficit?: number
}

/** Recovery judges past spending against the cycle plan, not cash left per future day. */
export function spendingPlanDaily(
  survival: { status: string; baselineDaily: number },
  defaultDaily: number,
): number {
  return Math.max(0, survival.status === 'active' ? survival.baselineDaily : defaultDaily)
}

/** One window and allowance for every value in the recovery banner. */
export function recoverySnapshot(pace: PaceSnapshot, buffer?: SpendBuffer | null, dailyLimit = 0) {
  const window = buffer && buffer.daysElapsed > 0 ? buffer : null
  const days = window?.daysElapsed ?? pace.days
  const spent = window?.spent ?? pace.total
  const dailyPlan = window?.dailyPlan ?? dailyLimit
  const spendingDeficit = Math.max(0, spent - dailyPlan * days)
  const cashDeficit = window?.cashDeficit ?? 0
  const spendingRecoveryDays = recoveryDays(spent, days, dailyPlan)
  return {
    days,
    spent,
    dailyPlan,
    average: days > 0 ? spent / days : 0,
    spendingDeficit,
    spendingRecoveryDays,
    cashDeficit,
    deficit: Math.max(spendingDeficit, cashDeficit),
    recoveryDays: Math.max(
      spendingRecoveryDays,
      dailyPlan > 0 ? ceilRecoveryDays(cashDeficit / dailyPlan) : 0,
    ),
  }
}

/**
 * Rate leftover actually stacks at. A hard daily cap always wins over the
 * even-split plan — otherwise leftover jumps by the plan-minus-limit gap
 * the moment recovery ends (e.g. 80k plan, 40k limit, 60k spent → 100k
 * leftover after one idle day).
 */
export function stackingDailyPlan(dailyPlan: number, dailyLimit?: number): number {
  if (!(dailyPlan > 0)) return 0
  if (dailyLimit && dailyLimit > 0) return Math.min(dailyPlan, dailyLimit)
  return dailyPlan
}

/** Today's allowance is already counted; keep every later day's plan in cash. */
export function futurePlannedCash(dailyPlan: number, daysLeft: number): number {
  return Math.max(0, dailyPlan) * Math.max(0, daysLeft - 1)
}

export function cashRecoveryDeficit(remaining: number, dailyPlan: number, daysLeft: number): number {
  const required = futurePlannedCash(dailyPlan, daysLeft)
  const deficit = required - remaining
  const precision = Number.EPSILON * Math.max(1, required, Math.abs(remaining)) * 4
  return deficit > precision ? deficit : 0
}

/**
 * Money left unused because spending ran under the daily allowance.
 *
 * Example: 100k/day plan, 16 days, 1.4M spent → expected 1.6M → 200k buffer.
 * Spending that lump still leaves remaining days on the original pace.
 * When `remaining` is set (current-balance window), the buffer never
 * exceeds cash still in the pot. When `dailyLimit` is set, leftover stacks
 * against min(plan, limit) and stays 0 while the running average is still
 * over the cap, so it waits out recovery days before growing — at most
 * one day's cap per idle day, never the unused even-split dump.
 * In a balance window, future days' allowances must also remain funded:
 * expenses excluded from the spending average can still have used real cash.
 */
export function spendBuffer(
  spent: number,
  dailyPlan: number,
  daysElapsed: number,
  remaining?: number,
  dailyLimit?: number,
  daysLeft?: number,
): SpendBuffer {
  const pace = stackingDailyPlan(dailyPlan, dailyLimit)
  const expected = pace > 0 && daysElapsed > 0 ? pace * daysElapsed : 0
  const futureCash = daysLeft !== undefined ? futurePlannedCash(pace, daysLeft) : 0
  const cashDeficit = remaining !== undefined && daysLeft !== undefined
    ? cashRecoveryDeficit(remaining, pace, daysLeft)
    : undefined
  let amount = expected > 0 ? expected - spent : 0
  if (amount < 0) amount = 0
  if (
    dailyLimit &&
    dailyLimit > 0 &&
    daysElapsed > 0 &&
    spent / daysElapsed > dailyLimit
  ) {
    amount = 0
  }
  if (remaining !== undefined) {
    amount = Math.min(amount, Math.max(0, remaining - futureCash))
  }
  return {
    amount: Math.round(amount),
    expected,
    spent,
    daysElapsed,
    dailyPlan: pace,
    ...(cashDeficit !== undefined ? { cashDeficit } : {}),
  }
}

/**
 * Buffer for an active current-balance window using its daily plan and spend so far.
 */
export function cycleSpendBuffer(
  dailyPlan: number,
  spent: number,
  remaining: number,
  start: Date,
  end: Date,
  now = new Date(),
  dailyLimit = 0,
): SpendBuffer {
  const from = startOfDay(start)
  const until = startOfDay(end)
  const today = startOfDay(now)
  const daysElapsed = Math.max(
    0,
    differenceInCalendarDays(today < until ? today : until, from) + 1,
  )
  const daysLeft = Math.max(0, differenceInCalendarDays(until, today) + 1)
  return spendBuffer(spent, dailyPlan, daysElapsed, remaining, dailyLimit || undefined, daysLeft)
}

/** Only an active recorded balance can fund future bill recovery. */
export function billFundingWindow(
  survival: { status: string; endDate: Date | null; remaining: number },
  buffer: SpendBuffer | null,
  now = new Date(),
  viewDate = now,
) {
  if (survival.status !== 'active' || !survival.endDate || !buffer) return null
  const elapsed = Math.max(0, differenceInCalendarDays(viewDate, now))
  return {
    endDate: format(survival.endDate, 'yyyy-MM-dd'),
    remaining: survival.remaining,
    recoveryDeficit: Math.max(0, buffer.spent - buffer.expected - elapsed * buffer.dailyPlan,
      (buffer.cashDeficit ?? 0) - elapsed * buffer.dailyPlan),
  }
}

/** Unused planned spend so far in the current window. */
export function confidentSpendBuffer(
  survival: {
    status: string
    baselineDaily: number
    netSpentThisCycle: number
    remaining: number
    cycleStart: Date | null
    budgetReset?: BankTransaction
    endDate: Date | null
    awaitingBalance?: boolean
  },
  expenses: Expense[],
  dailyLimit: number,
  now = new Date(),
): SpendBuffer | null {
  if (survival.status === 'active' && survival.cycleStart && survival.endDate) {
    return cycleSpendBuffer(
      survival.baselineDaily,
      survival.netSpentThisCycle,
      survival.remaining,
      survival.budgetReset ? parseISO(survival.budgetReset.date) : survival.cycleStart,
      survival.endDate,
      now,
      dailyLimit,
    )
  }
  if (dailyLimit > 0) return monthSpendBuffer(expenses, dailyLimit, now)
  return null
}

/**
 * Buffer vs a hard daily limit for the current month (zero days included).
 */
export function monthSpendBuffer(
  expenses: Expense[],
  dailyLimit: number,
  now = new Date(),
): SpendBuffer {
  const start = startOfMonth(now)
  const today = startOfDay(now)
  const daysElapsed = Math.max(1, differenceInCalendarDays(today, start) + 1)
  const spent = thisMonthTotal(limitExpenses(expenses), now)
  return spendBuffer(spent, dailyLimit, daysElapsed, undefined, dailyLimit)
}

export function trackingPace(
  expenses: Expense[],
  dailyLimit: number,
  now = new Date(),
): PaceSnapshot {
  const end = startOfDay(now)
  const spends = limitExpenses(expenses)
  if (spends.length === 0) {
    return {
      start: null,
      end,
      days: 0,
      total: 0,
      average: 0,
      allowed: 0,
      overBudget: 0,
    }
  }

  const earliest = spends.reduce(
    (min, e) => (e.date < min ? e.date : min),
    spends[0]!.date,
  )
  const start = startOfDay(parseISO(earliest))
  const days = Math.max(1, differenceInCalendarDays(end, start) + 1)
  const total = totalInRange(spends, start, end)
  const average = total / days
  const allowed = dailyLimit * days
  const overBudget = total - allowed

  return { start, end, days, total, average, allowed, overBudget }
}

/**
 * Days of zero spending needed so average ≤ dailyLimit.
 *
 * Example: total 50k over 1 day, limit 100k → 0 recovery days.
 * Example: total 250k over 1 day, limit 100k → need 2 days
 *   (250k / 3 days ≈ 83k ≤ 100k).
 */
export function recoveryDays(
  totalSpend: number,
  daysElapsed: number,
  dailyLimit: number,
): number {
  if (dailyLimit <= 0 || daysElapsed <= 0 || totalSpend <= 0) return 0
  if (totalSpend / daysElapsed <= dailyLimit) return 0
  // min d: totalSpend / (daysElapsed + d) ≤ dailyLimit
  // d ≥ totalSpend/dailyLimit - daysElapsed
  return ceilRecoveryDays(totalSpend / dailyLimit - daysElapsed)
}

/** Fractional daily plans must not turn an exact boundary into an extra day. */
function ceilRecoveryDays(days: number): number {
  return Math.max(0, Math.ceil(days - Number.EPSILON * Math.max(1, Math.abs(days)) * 4))
}

/** Recovery if only today’s spend mattered (same math with 1 day). */
export function todayRecoveryDays(todaySpend: number, dailyLimit: number): number {
  return recoveryDays(todaySpend, 1, dailyLimit)
}

/**
 * Today is over the daily cap, but quieter earlier days still keep
 * the planned window (or running average) on pace.
 *
 * A supplied buffer is authoritative for its planning window; a different
 * first-log average must not hide a deficit in that window.
 */
export function unusedDaysCoverToday(
  todaySpend: number,
  dailyLimit: number,
  buffer: SpendBuffer | null | undefined,
  pace: PaceSnapshot,
): boolean {
  if (!(dailyLimit > 0) || todaySpend <= dailyLimit) return false
  if (buffer && buffer.daysElapsed > 0) {
    return buffer.daysElapsed > 1 && buffer.expected > 0 && buffer.spent <= buffer.expected &&
      !(buffer.cashDeficit && buffer.cashDeficit > 0)
  }
  return pace.days > 1 && pace.average <= dailyLimit
}

export function categoryBreakdown(
  expenses: Expense[],
  start: Date,
  end: Date,
): { category: CategoryId; total: number }[] {
  const map = new Map<CategoryId, number>()
  for (const e of spendingExpenses(expenses)) {
    if (isRecoveryIncome(e)) continue
    const d = parseISO(e.date)
    if (!isWithinInterval(d, { start: startOfDay(start), end })) continue
    map.set(e.category, (map.get(e.category) ?? 0) + e.amount)
  }
  return [...map.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total)
}

export function dailySeries(
  expenses: Expense[],
  days: number,
  now = new Date(),
): { date: string; label: string; total: number; limit: number }[] {
  const start = startOfDay(subDays(now, days - 1))
  return eachDayOfInterval({ start, end: startOfDay(now) }).map((d) => ({
    date: format(d, 'yyyy-MM-dd'),
    label: format(d, "M-'р' 'сарын' d"),
    total: totalOnDate(expenses, d),
    limit: 0, // filled by caller if needed
  }))
}

export function monthOverMonthChange(
  expenses: Expense[],
  now = new Date(),
): number | null {
  const current = thisMonthTotal(expenses, now)
  const previous = lastMonthTotal(expenses, now)
  if (previous === 0) return current === 0 ? 0 : null
  return ((current - previous) / previous) * 100
}

export function daysTracked(expenses: Expense[]): number {
  return new Set(spendingExpenses(expenses).filter((e) => !isRecoveryIncome(e)).map((e) => e.date)).size
}

export function currentStreak(expenses: Expense[], now = new Date()): number {
  const dates = new Set(spendingExpenses(expenses).filter((e) => !isRecoveryIncome(e)).map((e) => e.date))
  let streak = 0
  let cursor = startOfDay(now)
  if (!dates.has(format(cursor, 'yyyy-MM-dd'))) {
    cursor = subDays(cursor, 1)
  }
  while (dates.has(format(cursor, 'yyyy-MM-dd'))) {
    streak += 1
    cursor = subDays(cursor, 1)
  }
  return streak
}

export function biggestExpense(
  expenses: Expense[],
  now = new Date(),
): Expense | null {
  const month = spendingExpenses(expenses).filter((e) =>
    !isRecoveryIncome(e) && isSameMonth(parseISO(e.date), now),
  )
  if (month.length === 0) return null
  return month.reduce((max, e) => (e.amount > max.amount ? e : max))
}

export function projectedMonthSpend(
  expenses: Expense[],
  now = new Date(),
): number {
  const start = startOfMonth(now)
  const dayOfMonth = now.getDate()
  const daysInMonth = endOfMonth(now).getDate()
  const soFar = totalInRange(expenses, start, now)
  if (dayOfMonth === 0) return 0
  return (soFar / dayOfMonth) * daysInMonth
}

export type ForeseePoint = {
  /** 1 = today, 2 = tomorrow, … through the end date. */
  day: number
  date: string
  label: string
  /** Spend averaged over `averagedOver` idle-inclusive days. */
  averageDaily: number
  /** Calendar days the average is spread across (past window + idle). */
  averagedOver: number
  underLimit: boolean
  remaining: number
  leftover: number
  daysLeft: number
  dailySurvival: number
  cashDeficit: number
}

/** Same spend window the pace / recovery banner uses. */
export function foreseeSpendWindow(
  buffer: SpendBuffer | null | undefined,
  pace: PaceSnapshot,
  todaySpend: number,
): { windowSpent: number; windowDays: number } {
  if (buffer && buffer.daysElapsed > 0) {
    return { windowSpent: buffer.spent, windowDays: buffer.daysElapsed }
  }
  if (pace.days > 0) {
    return { windowSpent: pace.total, windowDays: pace.days }
  }
  return { windowSpent: Math.max(0, todaySpend), windowDays: 1 }
}

/**
 * What leftover / daily average look like if you spend ₮0 from tomorrow
 * through a chosen day (today → end date, inclusive).
 *
 * When the recovery-banner window is already over the daily limit, the
 * average includes those overspent days (not only today). Leftover waits
 * out the deficit, then stacks unused cap (min of even-split and the
 * hard daily limit) — not the unused even-split dump.
 * Future planned days stay reserved even when the spending average recovers.
 */
export function foreseeThroughEnd(input: {
  todaySpend: number
  dailyLimit: number
  remaining: number
  daysLeft: number
  leftoverToday: number
  dailyPlan: number
  today: Date
  windowSpent?: number
  windowDays?: number
}): ForeseePoint[] {
  const days = Math.max(0, Math.floor(input.daysLeft))
  if (days <= 0) return []
  const today = startOfDay(input.today)
  const remaining = input.remaining
  const windowDays =
    input.windowDays && input.windowDays > 0 ? Math.floor(input.windowDays) : 1
  const windowSpent =
    typeof input.windowSpent === 'number' && input.windowSpent >= 0
      ? input.windowSpent
      : input.todaySpend
  const windowAverage = windowDays > 0 ? windowSpent / windowDays : input.todaySpend
  const useWindowAverage = input.dailyLimit > 0 && windowAverage > input.dailyLimit
  const points: ForeseePoint[] = []
  for (let day = 1; day <= days; day++) {
    const date = addDays(today, day - 1)
    const elapsed = windowDays + day - 1
    const averagedOver = useWindowAverage ? elapsed : day
    const spendForAverage = useWindowAverage ? windowSpent : input.todaySpend
    const averageDaily = averagedOver > 0 ? spendForAverage / averagedOver : 0
    const daysLeft = days - day + 1
    const buffer =
      input.dailyPlan > 0
        ? spendBuffer(
            windowSpent,
            input.dailyPlan,
            elapsed,
            remaining,
            input.dailyLimit || undefined,
            daysLeft,
          )
        : null
    const leftoverRaw = buffer?.amount ?? input.leftoverToday + input.dailyPlan * (day - 1)
    const leftover = Math.round(
      Math.min(Math.max(0, leftoverRaw), Math.max(0, remaining)),
    )
    points.push({
      day,
      date: format(date, 'yyyy-MM-dd'),
      label: format(date, "M-'р' 'сарын' d"),
      averageDaily,
      averagedOver,
      underLimit: (!(input.dailyLimit > 0) || averageDaily <= input.dailyLimit) &&
        !(buffer?.cashDeficit && buffer.cashDeficit > 0),
      remaining,
      leftover,
      daysLeft,
      dailySurvival: daysLeft > 0 ? remaining / daysLeft : 0,
      cashDeficit: buffer?.cashDeficit ?? 0,
    })
  }
  return points
}
