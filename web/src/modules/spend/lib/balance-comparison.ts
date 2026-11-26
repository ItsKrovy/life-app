import { addDays, differenceInCalendarDays, format, parseISO, startOfDay, subMonths } from 'date-fns'
import type { AppData, Expense, RevenueConfig } from '../types'
import { latestRevenue, resolveEndDate, resolveSpendFrom, survivalSnapshot } from './revenue'
import { bankBalanceOn } from './bank-ledger'

export type BalanceComparisonStatus = 'available' | 'no_active_cycle' | 'no_history' | 'shorter_cycle' | 'before_reset'

export type BalanceComparisonPoint = {
  status: BalanceComparisonStatus
  date: string | null
  monthEndAdjusted: boolean
  cycleStart: string | null
  cycleEnd: string | null
  cycleDay: number | null
  balance: number | null
  /** Historical balance minus today's balance. Positive means today has less. */
  gap: number | null
  zeroSpendDays: number | null
  exceedsCycle: boolean
  source?: 'bank' | 'estimate'
  observedOn?: string
}

export type BalanceComparison = {
  today: string
  currentBalance: number | null
  dailyPlan: number
  fullDaysLeft: number
  sameDateLastMonth: BalanceComparisonPoint
  previousCycleDay: BalanceComparisonPoint
  basis?: 'bank' | 'estimate'
  currentObservedOn?: string
}

type Cycle = {
  revenue: RevenueConfig
  expenses: Expense[]
  start: Date
  end: Date
}

function cycle(revenue: RevenueConfig, expenses: Expense[], now: Date): Cycle | null {
  if (!latestRevenue(revenue)) return null
  // A planning-window reset does not start a new financial cycle.
  const original = revenue.windowBeforeReset?.spendFrom
  const start = original ? startOfDay(parseISO(original)) : resolveSpendFrom(revenue, expenses, now)
  const end = resolveEndDate(revenue, now)
  if (!end || !Number.isFinite(start.getTime()) || start > end) return null
  return { revenue, expenses, start, end }
}

function emptyPoint(status: BalanceComparisonStatus, date: Date | null): BalanceComparisonPoint {
  return {
    status, date: date ? format(date, 'yyyy-MM-dd') : null,
    monthEndAdjusted: false, cycleStart: null, cycleEnd: null, cycleDay: null,
    balance: null, gap: null, zeroSpendDays: null, exceedsCycle: false,
  }
}

/**
 * Read-only ledger estimates, not historical bank statements. Reconciliations,
 * refunds and setting edits can revise the saved cycle's starting pot later.
 * Compare both sides before unpaid bill holds: old bill schedules aren't saved.
 */
export function buildBalanceComparison(data: AppData, now = new Date()): BalanceComparison {
  if (data.dailyBalances?.length) return buildRecordedBalanceComparison(data, now)
  const today = startOfDay(now)
  const monthDate = subMonths(today, 1)
  const live = cycle(data.revenue, data.expenses, today)
  const survival = survivalSnapshot(data.revenue, data.expenses, today, { bankTransactions: data.bankTransactions })
  const active = live && today >= live.start && survival.status === 'active'
  const result: BalanceComparison = {
    today: format(today, 'yyyy-MM-dd'),
    currentBalance: active ? money(survival.remaining) : null,
    dailyPlan: active ? survival.baselineDaily : 0,
    fullDaysLeft: active ? Math.max(0, survival.daysLeft - 1) : 0,
    sameDateLastMonth: emptyPoint(active ? 'no_history' : 'no_active_cycle', monthDate),
    previousCycleDay: emptyPoint(active ? 'no_history' : 'no_active_cycle', null),
    basis: 'estimate',
  }
  result.sameDateLastMonth.monthEndAdjusted = monthDate.getDate() !== today.getDate()
  if (!active) return result

  const archives = (data.archives ?? []).flatMap((archive) => {
    const saved = cycle(archive.revenue, archive.expenses, today)
    return saved ? [saved] : []
  }).sort((a, b) => b.start.getTime() - a.start.getTime())
  const cycles = [live, ...archives].sort((a, b) => b.start.getTime() - a.start.getTime())

  // Early paydays close the preceding cycle even if its planned end was later.
  const ended = (saved: Cycle): Cycle => {
    const next = cycles.filter((other) => other.start > saved.start)
      .reduce<Date | null>((first, other) => !first || other.start < first ? other.start : first, null)
    const end = next && next <= saved.end ? addDays(next, -1) : saved.end
    return { ...saved, end }
  }

  const compare = (saved: Cycle, date: Date): BalanceComparisonPoint => {
    const point = emptyPoint('no_history', date)
    point.cycleStart = format(saved.start, 'yyyy-MM-dd')
    point.cycleEnd = format(saved.end, 'yyyy-MM-dd')
    point.cycleDay = differenceInCalendarDays(date, saved.start) + 1
    if (date < saved.start || date > saved.end) return point
    if (date < resolveSpendFrom(saved.revenue, saved.expenses, today)) {
      point.status = 'before_reset'
      return point
    }
    // Never apply a balance recorded later to an earlier date.
    const entries = saved.revenue.entries.filter((entry) => entry.receivedOn <= format(date, 'yyyy-MM-dd'))
    if (!entries.length) return point
    const snapshot = survivalSnapshot({ ...saved.revenue, entries }, saved.expenses, date)
    if (snapshot.status !== 'active') return point
    point.status = 'available'
    point.source = 'estimate'
    point.balance = money(snapshot.remaining)
    point.gap = money(point.balance - result.currentBalance!)
    point.zeroSpendDays = point.gap <= 0 ? 0 : result.dailyPlan > 0
      ? Math.ceil(point.gap / result.dailyPlan) : null
    point.exceedsCycle = point.zeroSpendDays !== null && point.zeroSpendDays > result.fullDaysLeft
    return point
  }

  const monthCycle = cycles.map(ended).find((saved) => monthDate >= saved.start && monthDate <= saved.end)
  if (monthCycle) result.sameDateLastMonth = compare(monthCycle, monthDate)
  result.sameDateLastMonth.monthEndAdjusted = monthDate.getDate() !== today.getDate()

  const previous = archives.find((saved) => saved.start < live.start)
  if (previous) {
    const saved = ended(previous)
    const date = addDays(saved.start, differenceInCalendarDays(today, live.start))
    result.previousCycleDay = date > saved.end
      ? { ...emptyPoint('shorter_cycle', date), cycleStart: format(saved.start, 'yyyy-MM-dd'),
          cycleEnd: format(saved.end, 'yyyy-MM-dd'), cycleDay: differenceInCalendarDays(today, live.start) + 1 }
      : compare(saved, date)
  }
  return result
}

/** Bank history reads saved daily records, never reconstructs mutable cycle pots. */
function buildRecordedBalanceComparison(data: AppData, now: Date): BalanceComparison {
  const today = startOfDay(now)
  const todayKey = format(today, 'yyyy-MM-dd')
  const monthDate = subMonths(today, 1)
  const current = bankBalanceOn(data, todayKey)
  const survival = survivalSnapshot(data.revenue, data.expenses, today, { bankTransactions: data.bankTransactions })
  const live = cycle(data.revenue, [], today)
  const result: BalanceComparison = {
    today: todayKey, basis: 'bank', currentBalance: current?.balance ?? null,
    currentObservedOn: current?.observedOn,
    dailyPlan: survival.status === 'active' ? survival.baselineDaily : 0,
    fullDaysLeft: survival.status === 'active' ? Math.max(0, survival.daysLeft - 1) : 0,
    sameDateLastMonth: emptyPoint('no_history', monthDate),
    previousCycleDay: emptyPoint('no_history', null),
  }
  const compare = (date: Date): BalanceComparisonPoint => {
    const point = emptyPoint('no_history', date)
    const saved = bankBalanceOn(data, format(date, 'yyyy-MM-dd'))
    if (!saved || !current) return point
    point.status = 'available'
    point.source = 'bank'
    point.observedOn = saved.observedOn
    point.balance = saved.balance
    point.gap = money(saved.balance - current.balance)
    point.zeroSpendDays = point.gap <= 0 ? 0 : result.dailyPlan > 0 ? Math.ceil(point.gap / result.dailyPlan) : null
    point.exceedsCycle = point.zeroSpendDays !== null && point.zeroSpendDays > result.fullDaysLeft
    return point
  }
  result.sameDateLastMonth = compare(monthDate)
  result.sameDateLastMonth.monthEndAdjusted = monthDate.getDate() !== today.getDate()
  if (!live) return result
  // Only cycle dates are needed for alignment; no archived expense totals are read.
  const previous = (data.archives ?? []).flatMap(archive => {
    const saved = cycle(archive.revenue, [], today)
    return saved && saved.start < live.start ? [saved] : []
  }).sort((a, b) => b.start.getTime() - a.start.getTime())[0]
  if (!previous) return result
  const end = live.start <= previous.end ? addDays(live.start, -1) : previous.end
  const date = addDays(previous.start, differenceInCalendarDays(today, live.start))
  result.previousCycleDay = {
    ...(date > end ? emptyPoint('shorter_cycle', date) : compare(date)),
    cycleStart: format(previous.start, 'yyyy-MM-dd'), cycleEnd: format(end, 'yyyy-MM-dd'),
    cycleDay: differenceInCalendarDays(today, live.start) + 1,
  }
  return result
}

function money(amount: number): number {
  return Math.round(amount * 100) / 100
}
