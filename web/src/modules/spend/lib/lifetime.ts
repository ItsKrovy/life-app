import { eachDayOfInterval, format, parseISO, startOfDay } from 'date-fns'
import {
  isSavingsExpense,
  isSelfTaxExpense,
  isLoanPaymentExpense,
  isRefundedExpense,
  isRecoveryIncome,
  type AppData,
  type CategoryId,
  type CycleArchive,
  type Expense,
  type RevenueEntry,
} from '../types'
import { evaluateAchievements, type Achievement } from './achievements'
import { archivePeriodLabel, lifetimeExpenses } from './archive'
import { planningAmount } from './savings'
import { spendingExpenses, sum, totalOnDate } from './stats'

export type { Achievement }

/** Consumption only — savings and self-tax transfers have their own totals. */
function consumeExpenses(expenses: Expense[]): Expense[] {
  return expenses.filter((e) => (!e.bet || e.bet.status === 'lost') && !isRecoveryIncome(e) && !isRefundedExpense(e) && !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e))
}

function parseDay(iso: string): Date {
  const raw = iso.length === 10 ? `${iso}T12:00:00` : iso
  return startOfDay(parseISO(raw))
}

function dayKey(date: Date): string {
  return format(startOfDay(date), 'yyyy-MM-dd')
}

export type LifetimeDay = {
  date: string
  total: number
}

export type LifetimeCycle = {
  id: string
  label: string
  live: boolean
  spend: number
  saved: number
  selfTax: number
  salary: number
  zeroDays: number
  expenseCount: number
  underBudget: boolean
}

export type LifetimeSummary = {
  cyclesCompleted: number
  liveCycle: boolean
  firstDate: string | null
  lastDate: string | null
  daysSpanned: number
  daysWithSpend: number
  totalSpend: number
  spendCount: number
  highestSpend: Expense | null
  lowestSpend: Expense | null
  highestDay: LifetimeDay | null
  lowestSpendDay: LifetimeDay | null
  zeroDays: number
  zeroDayPercent: number
  longestZeroStreak: number
  currentZeroStreak: number
  totalSaved: number
  savingsCount: number
  biggestSavings: Expense | null
  totalSelfTax: number
  selfTaxCount: number
  biggestSelfTax: Expense | null
  totalSalary: number
  salaryCount: number
  biggestSalary: RevenueEntry | null
  averageSalary: number
  averageDaily: number
  savingsRate: number | null
  spendRate: number | null
  topCategory: { category: CategoryId; total: number } | null
  wishesBought: number
  cycles: LifetimeCycle[]
  bestCycle: LifetimeCycle | null
  worstCycle: LifetimeCycle | null
  achievements: Achievement[]
}

function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  const byId = new Map<string, T>()
  for (const row of rows) byId.set(row.id, row)
  return [...byId.values()]
}

function allRevenueEntries(data: AppData): RevenueEntry[] {
  const rows: RevenueEntry[] = []
  for (const archive of data.archives ?? []) {
    rows.push(...(archive.revenue.entries ?? []))
  }
  rows.push(...(data.revenue.entries ?? []))
  return uniqueById(rows)
}

function pickExtreme(
  expenses: Expense[],
  prefer: 'max' | 'min',
): Expense | null {
  if (expenses.length === 0) return null
  return expenses.reduce((best, row) => {
    if (prefer === 'max') return row.amount > best.amount ? row : best
    return row.amount < best.amount ? row : best
  })
}

function zeroStats(
  expenses: Expense[],
  from: Date,
  to: Date,
): { zeroDays: number; longest: number; current: number; daysSpanned: number } {
  if (to < from) {
    return { zeroDays: 0, longest: 0, current: 0, daysSpanned: 0 }
  }
  const days = eachDayOfInterval({ start: from, end: to })
  let zeroDays = 0
  let longest = 0
  let run = 0
  let current = 0
  let countingCurrent = true
  for (let i = days.length - 1; i >= 0; i--) {
    const total = totalOnDate(expenses, days[i]!)
    if (total <= 0) {
      zeroDays += 1
      run += 1
      if (run > longest) longest = run
      if (countingCurrent) current += 1
    } else {
      run = 0
      countingCurrent = false
    }
  }
  return { zeroDays, longest, current, daysSpanned: days.length }
}

function cycleFromExpenses(
  id: string,
  label: string,
  live: boolean,
  expenses: Expense[],
  salary: number,
  spendable: number,
  from: Date | null,
  to: Date | null,
): LifetimeCycle {
  const spendRows = consumeExpenses(expenses)
  const saved = sum(expenses.filter(isSavingsExpense).map((e) => e.amount))
  const selfTax = sum(expenses.filter(isSelfTaxExpense).map((e) => e.amount))
  const spend = sum(spendingExpenses(expenses).map((e) => e.amount))
  const range =
    from && to && to >= from
      ? zeroStats(expenses, from, to)
      : { zeroDays: 0, longest: 0, current: 0, daysSpanned: 0 }
  return {
    id,
    label,
    live,
    spend,
    saved,
    selfTax,
    salary,
    zeroDays: range.zeroDays,
    expenseCount: spendRows.length,
    underBudget: spendable > 0 && spend < spendable,
  }
}

function cycleWindow(
  spendFrom: string | undefined,
  endDate: string | undefined,
  expenses: Expense[],
  now: Date,
): { from: Date | null; to: Date | null } {
  const today = startOfDay(now)
  const fromIso =
    spendFrom ??
    expenses.reduce<string | undefined>(
      (min, e) => (!min || e.date < min ? e.date : min),
      undefined,
    )
  const from = fromIso ? parseDay(fromIso) : null
  const end = endDate ? parseDay(endDate) : today
  const to = end < today ? end : today
  return { from, to }
}

function archiveCycle(archive: CycleArchive, now: Date): LifetimeCycle {
  const entry = archive.revenue.entries[0]
  const salary = sum((archive.revenue.entries ?? []).map((e) => e.amount))
  const spendable = entry
    ? planningAmount(entry.amount, archive.revenue)
    : 0
  const { from, to } = cycleWindow(
    archive.revenue.spendFrom,
    archive.revenue.endDate,
    archive.expenses,
    now,
  )
  return cycleFromExpenses(
    archive.id,
    archivePeriodLabel(archive),
    false,
    archive.expenses,
    salary,
    spendable,
    from,
    to,
  )
}

function liveCycle(data: AppData, now: Date): LifetimeCycle | null {
  const hasLive =
    (data.revenue.entries?.length ?? 0) > 0 || data.expenses.length > 0
  if (!hasLive) return null
  const salary = sum((data.revenue.entries ?? []).map((e) => e.amount))
  const entry = data.revenue.entries[0]
  const spendable = entry ? planningAmount(entry.amount, data.revenue) : 0
  const { from, to } = cycleWindow(
    data.revenue.spendFrom,
    data.revenue.endDate,
    data.expenses,
    now,
  )
  return cycleFromExpenses(
    'live',
    'This cycle',
    true,
    data.expenses,
    salary,
    spendable,
    from,
    to,
  )
}

export function lifetimeSummary(
  data: AppData,
  now = new Date(),
): LifetimeSummary {
  const today = startOfDay(now)
  const expenses = lifetimeExpenses(data)
  const spendRows = consumeExpenses(expenses)
  const savingsRows = expenses.filter(isSavingsExpense)
  const selfTaxRows = expenses.filter(isSelfTaxExpense)
  const salaries = allRevenueEntries(data)

  const highestSpend = pickExtreme(spendRows, 'max')
  const lowestSpend = pickExtreme(spendRows, 'min')
  const biggestSavings = pickExtreme(savingsRows, 'max')
  const biggestSelfTax = pickExtreme(selfTaxRows, 'max')
  const biggestSalary =
    salaries.length === 0
      ? null
      : salaries.reduce((best, row) => (row.amount > best.amount ? row : best))

  const dates = spendRows.map((e) => e.date).sort()
  const firstDate = dates[0] ?? null
  const lastDate = dates[dates.length - 1] ?? null
  const from = firstDate ? parseDay(firstDate) : null
  const zeros = from
    ? zeroStats(expenses, from, today)
    : { zeroDays: 0, longest: 0, current: 0, daysSpanned: 0 }

  const dailyTotals: LifetimeDay[] = from
    ? eachDayOfInterval({ start: from, end: today }).map((d) => ({
        date: dayKey(d),
        total: totalOnDate(expenses, d),
      }))
    : []
  const spendDays = dailyTotals.filter((d) => d.total > 0)
  const highestDay =
    dailyTotals.length === 0
      ? null
      : dailyTotals.reduce((best, row) => (row.total > best.total ? row : best))
  const lowestSpendDay =
    spendDays.length === 0
      ? null
      : spendDays.reduce((best, row) => (row.total < best.total ? row : best))

  const byCategory = new Map<CategoryId, number>()
  for (const row of spendRows) {
    byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amount)
  }
  const topCategory = [...byCategory.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total)[0] ?? null

  const totalSpend = sum(spendingExpenses(expenses).map((e) => e.amount))
  const totalSaved = sum(savingsRows.map((e) => e.amount))
  const totalSelfTax = sum(selfTaxRows.map((e) => e.amount))
  const totalSalary = sum(salaries.map((e) => e.amount))
  const live = liveCycle(data, now)
  const archived = (data.archives ?? []).map((a) => archiveCycle(a, now))
  const cycles = live ? [live, ...archived] : archived
  const closed = cycles.filter((c) => !c.live)
  const bestCycle =
    closed.length === 0
      ? null
      : closed.reduce((best, row) => (row.spend < best.spend ? row : best))
  const worstCycle =
    closed.length === 0
      ? null
      : closed.reduce((best, row) => (row.spend > best.spend ? row : best))

  return {
    cyclesCompleted: archived.length,
    liveCycle: Boolean(live),
    firstDate,
    lastDate,
    daysSpanned: zeros.daysSpanned,
    daysWithSpend: spendDays.length,
    totalSpend,
    spendCount: spendRows.length,
    highestSpend,
    lowestSpend,
    highestDay: highestDay && highestDay.total > 0 ? highestDay : null,
    lowestSpendDay,
    zeroDays: zeros.zeroDays,
    zeroDayPercent:
      zeros.daysSpanned > 0 ? (zeros.zeroDays / zeros.daysSpanned) * 100 : 0,
    longestZeroStreak: zeros.longest,
    currentZeroStreak: zeros.current,
    totalSaved,
    savingsCount: savingsRows.length,
    biggestSavings,
    totalSelfTax,
    selfTaxCount: selfTaxRows.length,
    biggestSelfTax,
    totalSalary,
    salaryCount: salaries.length,
    biggestSalary,
    averageSalary: salaries.length > 0 ? totalSalary / salaries.length : 0,
    averageDaily: zeros.daysSpanned > 0 ? totalSpend / zeros.daysSpanned : 0,
    savingsRate: totalSalary > 0 ? totalSaved / totalSalary : null,
    spendRate: totalSalary > 0 ? totalSpend / totalSalary : null,
    topCategory,
    wishesBought: (data.wishes ?? []).filter((w) => Boolean(w.boughtAt)).length,
    cycles,
    bestCycle,
    worstCycle,
    achievements: evaluateAchievements(data, now),
  }
}
