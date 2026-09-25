import {
  differenceInCalendarDays,
  eachDayOfInterval,
  format,
  getDay,
  getISOWeek,
  getISOWeekYear,
  parseISO,
  startOfDay,
} from 'date-fns'
import { DEFAULT_TIME_ZONE } from '../../../lib/timezone'
import {
  DEFAULT_SELF_TAX_RATE,
  isSavingsExpense,
  isSelfTaxExpense,
  type AppData,
  type CategoryId,
  type CycleArchive,
  type Expense,
  type Wish,
} from '../types'
import { lifetimeExpenses } from './archive'
import { planningAmount } from './savings'
import { isTaxableExpense, selfTaxOnAmount } from './selfTax'
import { sum } from './stats'

export type AchievementStars = 1 | 2 | 3

export type AchievementCategoryId =
  | 'discipline'
  | 'recovery'
  | 'self-tax'
  | 'savings'
  | 'cycles'
  | 'logging'
  | 'wishlist'
  | 'longevity'
  | 'secret'

export type Achievement = {
  id: string
  title: string
  description: string
  earned: boolean
  stars: AchievementStars
  category: AchievementCategoryId
  secret?: boolean
}

export const ACHIEVEMENT_CATEGORIES: Array<{
  id: AchievementCategoryId
  title: string
  blurb: string
}> = [
  { id: 'discipline', title: 'Daily discipline', blurb: 'Stay under the line' },
  { id: 'recovery', title: 'Recovery & zero days', blurb: '₮0 days and bounce-backs' },
  { id: 'self-tax', title: 'Self-tax pot', blurb: 'The 15% system' },
  { id: 'savings', title: 'Savings transfers', blurb: 'Park money for later' },
  { id: 'cycles', title: 'Cycle management', blurb: 'Payday windows' },
  { id: 'logging', title: 'Expense tracking', blurb: 'Keep the books' },
  { id: 'wishlist', title: 'Wishlists', blurb: 'Wait, then buy' },
  { id: 'longevity', title: 'Longevity', blurb: 'Still here' },
  { id: 'secret', title: 'Secret & combos', blurb: 'Hidden challenges' },
]

type DayFacts = {
  date: string
  weekday: number
  spend: number
  spendCount: number
  hasLimit: boolean
  limit: number
  underLimit: boolean
  overLimit: boolean
  severeOver: boolean
  remaining: number
  taxGenerated: number
  firstHour: number | null
  lastHour: number | null
  sameDayLogged: boolean
  activity: boolean
  notes: number
  minPurchase: number | null
}

type CycleFacts = {
  id: string
  live: boolean
  salary: number
  spendable: number
  spend: number
  saved: number
  remaining: number
  days: DayFacts[]
  zeroDays: number
  overLimitDays: number
  underLimitDays: number
  taxGenerated: number
  cycleStartSavings: boolean
  cycleStartSelfTax: boolean
  hasCustomSetup: boolean
  from: string | null
  to: string | null
  dailyLimit: number
  halfwayRemainingPct: number | null
}

function parseDay(iso: string): Date {
  const raw = iso.length === 10 ? `${iso}T12:00:00` : iso
  return startOfDay(parseISO(raw))
}

function dayKey(date: Date): string {
  return format(startOfDay(date), 'yyyy-MM-dd')
}

function consumeExpenses(expenses: Expense[]): Expense[] {
  return expenses.filter((e) => !isSavingsExpense(e) && !isSelfTaxExpense(e))
}

function wallClock(
  iso: string,
  timeZone = DEFAULT_TIME_ZONE,
): { date: string; hour: number } {
  const instant = new Date(iso)
  if (Number.isNaN(instant.getTime())) {
    return { date: iso.slice(0, 10), hour: 0 }
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const n = (type: string) => parts.find((part) => part.type === type)?.value
  return {
    date: `${n('year')}-${n('month')}-${n('day')}`,
    hour: Number(n('hour') ?? 0),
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

function taxOn(expense: Expense, rate: number): number {
  if (!isTaxableExpense(expense)) return 0
  const base = expense.taxedAmount ?? expense.amount
  return selfTaxOnAmount(base, rate)
}

function longestTrueRun(flags: boolean[]): number {
  let best = 0
  let run = 0
  for (const flag of flags) {
    if (flag) {
      run += 1
      if (run > best) best = run
    } else {
      run = 0
    }
  }
  return best
}

function someSeq<T>(
  items: T[],
  n: number,
  pred: (slice: T[]) => boolean,
): boolean {
  if (items.length < n) return false
  for (let i = 0; i <= items.length - n; i++) {
    if (pred(items.slice(i, i + n))) return true
  }
  return false
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    const list = map.get(k)
    if (list) list.push(item)
    else map.set(k, [item])
  }
  return map
}

function maxSimultaneousWishes(wishes: Wish[], now: Date): number {
  const events: Array<{ t: number; d: number }> = []
  for (const wish of wishes) {
    const start = new Date(wish.createdAt).getTime()
    if (Number.isNaN(start)) continue
    const endRaw = wish.boughtAt ? new Date(wish.boughtAt).getTime() : now.getTime()
    const end = Number.isNaN(endRaw) ? now.getTime() : endRaw
    events.push({ t: start, d: 1 }, { t: end, d: -1 })
  }
  events.sort((a, b) => a.t - b.t || a.d - b.d)
  let cur = 0
  let max = 0
  for (const event of events) {
    cur += event.d
    if (cur > max) max = cur
  }
  return max
}

function waitDays(wish: Wish): number | null {
  if (!wish.boughtAt) return null
  const created = new Date(wish.createdAt)
  const bought = new Date(wish.boughtAt)
  if (Number.isNaN(created.getTime()) || Number.isNaN(bought.getTime())) return null
  return Math.max(0, differenceInCalendarDays(bought, created))
}

type Slice = {
  id: string
  live: boolean
  expenses: Expense[]
  salary: number
  spendable: number
  dailyLimit: number
  taxRate: number
  from: Date | null
  to: Date | null
  hasCustomSetup: boolean
}

function archiveSlice(archive: CycleArchive, now: Date): Slice {
  const salary = sum((archive.revenue.entries ?? []).map((e) => e.amount))
  const entry = archive.revenue.entries[0]
  const spendable = entry ? planningAmount(entry.amount, archive.revenue) : 0
  const { from, to } = cycleWindow(
    archive.revenue.spendFrom,
    archive.revenue.endDate,
    archive.expenses,
    now,
  )
  return {
    id: archive.id,
    live: false,
    expenses: archive.expenses,
    salary,
    spendable,
    dailyLimit: archive.budget?.dailyLimit ?? 0,
    taxRate: archive.selfTax?.rate ?? DEFAULT_SELF_TAX_RATE,
    from,
    to,
    hasCustomSetup:
      salary > 0 &&
      Boolean(archive.revenue.spendFrom) &&
      Boolean(archive.revenue.endDate),
  }
}

function liveSlice(data: AppData, now: Date): Slice | null {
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
  return {
    id: 'live',
    live: true,
    expenses: data.expenses,
    salary,
    spendable,
    dailyLimit: data.budget?.dailyLimit ?? 0,
    taxRate: data.selfTax?.rate ?? DEFAULT_SELF_TAX_RATE,
    from,
    to,
    hasCustomSetup:
      salary > 0 && Boolean(data.revenue.spendFrom) && Boolean(data.revenue.endDate),
  }
}

function sliceContains(slice: Slice, date: Date): boolean {
  if (!slice.from || !slice.to) return false
  return date >= slice.from && date <= slice.to
}

function halfLimit(day: DayFacts): boolean {
  if (!day.hasLimit || day.limit <= 0) return false
  return day.spend === Math.round(day.limit / 2)
}

function buildDays(
  expenses: Expense[],
  slices: Slice[],
  from: Date,
  to: Date,
): DayFacts[] {
  const spendByDate = groupBy(consumeExpenses(expenses), (e) => e.date)
  const activityDates = new Set<string>()
  const hoursByDate = new Map<string, number[]>()
  for (const expense of expenses) {
    const clock = wallClock(expense.createdAt)
    activityDates.add(clock.date)
    const hours = hoursByDate.get(clock.date)
    if (hours) hours.push(clock.hour)
    else hoursByDate.set(clock.date, [clock.hour])
  }

  return eachDayOfInterval({ start: from, end: to }).map((date) => {
    const key = dayKey(date)
    const slice = slices.find((s) => sliceContains(s, date))
    const limit = slice && slice.dailyLimit > 0 ? slice.dailyLimit : 0
    const hasLimit = limit > 0
    const rows = spendByDate.get(key) ?? []
    const spend = sum(rows.map((e) => e.amount))
    const rate = slice?.taxRate ?? DEFAULT_SELF_TAX_RATE
    const taxGenerated = sum(rows.map((e) => taxOn(e, rate)))
    const hours = hoursByDate.get(key) ?? []
    const sameDayLogged =
      rows.length > 0 &&
      rows.every((e) => wallClock(e.createdAt).date === e.date)
    const overLimit = hasLimit && spend > limit
    return {
      date: key,
      weekday: getDay(date),
      spend,
      spendCount: rows.length,
      hasLimit,
      limit,
      underLimit: hasLimit && spend <= limit,
      overLimit,
      severeOver: hasLimit && spend > limit * 1.5,
      remaining: hasLimit ? limit - spend : 0,
      taxGenerated,
      firstHour: hours.length ? Math.min(...hours) : null,
      lastHour: hours.length ? Math.max(...hours) : null,
      sameDayLogged,
      activity: activityDates.has(key),
      notes: rows.filter((e) => e.note.trim().length > 0).length,
      minPurchase: rows.length ? Math.min(...rows.map((e) => e.amount)) : null,
    }
  })
}

function cycleFacts(slice: Slice, days: DayFacts[]): CycleFacts {
  const inCycle = days.filter((d) => {
    if (!slice.from || !slice.to) return false
    const date = parseDay(d.date)
    return date >= slice.from && date <= slice.to
  })
  const spend = sum(inCycle.map((d) => d.spend))
  const saved = sum(slice.expenses.filter(isSavingsExpense).map((e) => e.amount))
  const remaining = slice.spendable - spend
  let halfwayRemainingPct: number | null = null
  if (slice.from && slice.to && slice.spendable > 0 && inCycle.length >= 2) {
    const span = eachDayOfInterval({ start: slice.from, end: slice.to })
    const mid = span[Math.floor((span.length - 1) / 2)]
    if (mid) {
      const midKey = dayKey(mid)
      const through = sum(
        inCycle.filter((d) => d.date <= midKey).map((d) => d.spend),
      )
      halfwayRemainingPct = (slice.spendable - through) / slice.spendable
    }
  }
  return {
    id: slice.id,
    live: slice.live,
    salary: slice.salary,
    spendable: slice.spendable,
    spend,
    saved,
    remaining,
    days: inCycle,
    zeroDays: inCycle.filter((d) => d.spend <= 0).length,
    overLimitDays: inCycle.filter((d) => d.overLimit).length,
    underLimitDays: inCycle.filter((d) => d.underLimit).length,
    taxGenerated: sum(inCycle.map((d) => d.taxGenerated)),
    cycleStartSavings: slice.expenses.some(
      (e) => isSavingsExpense(e) && e.revenueEntryId,
    ),
    cycleStartSelfTax: slice.expenses.some(
      (e) => isSelfTaxExpense(e) && e.revenueEntryId,
    ),
    hasCustomSetup: slice.hasCustomSetup,
    from: slice.from ? dayKey(slice.from) : null,
    to: slice.to ? dayKey(slice.to) : null,
    dailyLimit: slice.dailyLimit,
    halfwayRemainingPct,
  }
}

function cycleAt(cycles: CycleFacts[], iso: string): CycleFacts | undefined {
  const key = iso.slice(0, 10)
  return cycles.find((c) => c.from && c.to && key >= c.from && key <= c.to)
}

function a(
  id: string,
  title: string,
  description: string,
  stars: AchievementStars,
  category: AchievementCategoryId,
  earned: boolean,
  secret = false,
): Achievement {
  return { id, title, description, stars, category, earned, secret }
}

export function evaluateAchievements(
  data: AppData,
  now = new Date(),
): Achievement[] {
  const today = startOfDay(now)
  const expenses = lifetimeExpenses(data)
  const spendRows = consumeExpenses(expenses)
  const savingsRows = expenses.filter(isSavingsExpense)
  const selfTaxRows = expenses.filter(isSelfTaxExpense)
  const live = liveSlice(data, now)
  const archived = (data.archives ?? []).map((row) => archiveSlice(row, now))
  const slices = live ? [...archived, live] : archived

  const dateSeeds = [
    ...expenses.map((e) => e.date),
    ...((data.revenue.entries ?? []).map((e) => e.receivedOn)),
    ...(data.archives ?? []).flatMap((archive) =>
      (archive.revenue.entries ?? []).map((e) => e.receivedOn),
    ),
  ].filter(Boolean)
  const firstIso = dateSeeds.length ? dateSeeds.reduce((min, d) => (d < min ? d : min)) : null
  const from = firstIso ? parseDay(firstIso) : null
  const days = from && today >= from ? buildDays(expenses, slices, from, today) : []

  const cycles = slices
    .map((slice) => cycleFacts(slice, days))
    .sort((x, y) => (x.from ?? '').localeCompare(y.from ?? ''))
  const closed = cycles.filter((c) => !c.live)

  const totalSaved = sum(savingsRows.map((e) => e.amount))
  const taxPaid = sum(selfTaxRows.map((e) => e.amount))
  const taxGenerated = sum(
    spendRows.map((e) => {
      const slice = slices.find((s) => {
        if (!s.from || !s.to) return false
        const date = parseDay(e.date)
        return date >= s.from && date <= s.to
      })
      return taxOn(e, slice?.taxRate ?? DEFAULT_SELF_TAX_RATE)
    }),
  )
  const totalSalary =
    sum((data.revenue.entries ?? []).map((e) => e.amount)) +
    sum(
      (data.archives ?? []).flatMap((archive) =>
        (archive.revenue.entries ?? []).map((e) => e.amount),
      ),
    )
  const wishes = data.wishes ?? []
  const bought = wishes.filter((w) => Boolean(w.boughtAt))
  const waitBought = bought
    .map(waitDays)
    .filter((n): n is number => n != null)
  const uniqueCategories = new Set<CategoryId>(
    expenses.map((e) => e.category),
  ).size
  const activityFlags = days.map((d) => d.activity)
  const underFlags = days.map((d) => d.underLimit)
  const zeroFlags = days.map((d) => d.spend <= 0)
  const sameDaySpendFlags = days.map(
    (d) => d.spendCount > 0 && d.sameDayLogged,
  )
  const isoWeeks = groupBy(days, (d) => {
    const date = parseDay(d.date)
    return `${getISOWeekYear(date)}-W${getISOWeek(date)}`
  })
  const months = groupBy(days, (d) => d.date.slice(0, 7))

  const consecutiveSavings = longestTrueRun(closed.map((c) => c.saved > 0))
  const longestZero = longestTrueRun(zeroFlags)
  const longestUnder = longestTrueRun(underFlags)
  const maxSameDayLogs = days.reduce((best, d) => Math.max(best, d.spendCount), 0)
  const maxBoughtWait = waitBought.length ? Math.max(...waitBought) : 0
  const boughtCycleIds = new Set(
    bought
      .map((w) => cycleAt(cycles, w.boughtAt ?? '')?.id)
      .filter((id): id is string => Boolean(id)),
  )

  const weekendWarrior = someSeq(
    days,
    2,
    (w) =>
      w[0]!.weekday === 6 &&
      w[1]!.weekday === 0 &&
      w[0]!.underLimit &&
      w[1]!.underLimit,
  )
  const zeroWeekend = someSeq(
    days,
    2,
    (w) =>
      w[0]!.weekday === 6 &&
      w[1]!.weekday === 0 &&
      w[0]!.spend <= 0 &&
      w[1]!.spend <= 0,
  )
  const midWeekSteady = someSeq(
    days,
    3,
    (w) =>
      w[0]!.weekday === 2 &&
      w[1]!.weekday === 3 &&
      w[2]!.weekday === 4 &&
      w.every((d) => d.hasLimit && d.spend <= d.limit * 0.7),
  )
  const midWeekSilence = someSeq(
    days,
    2,
    (w) =>
      w[0]!.weekday === 3 &&
      w[1]!.weekday === 4 &&
      w[0]!.spend <= 0 &&
      w[1]!.spend <= 0,
  )
  const budgetCushion = [...isoWeeks.values()].some((week) => {
    const limited = week.filter((d) => d.hasLimit)
    if (limited.length < 3) return false
    const allowed = sum(limited.map((d) => d.limit))
    const spent = sum(limited.map((d) => d.spend))
    return allowed > 0 && allowed - spent >= allowed * 0.3
  })
  const flawlessMonth = [...months.values()].some((month) => {
    if (month.length < 28) return false
    return month.every((d) => d.hasLimit && !d.overLimit)
  })
  const quarterlyDiscipline = someSeq(
    days,
    90,
    (w) => w.filter((d) => d.overLimit).length < 3,
  )
  const pantryRaid = [...isoWeeks.values()].some(
    (week) => week.filter((d) => d.spend <= 0).length >= 3,
  )
  const halfMonthFreeze = [...months.values()].some(
    (month) => month.filter((d) => d.spend <= 0).length >= 15,
  )
  const taxWeek = [...isoWeeks.values()].some(
    (week) => sum(week.map((d) => d.taxGenerated)) > 10_000,
  )
  const consistentTithe = someSeq(
    closed,
    3,
    (w) => w.every((c) => c.taxGenerated >= 20_000),
  )
  const stableRhythm = someSeq(closed, 3, (w) => {
    const spends = w.map((c) => c.spend)
    const mean = sum(spends) / spends.length
    if (mean <= 0) return false
    return (Math.max(...spends) - Math.min(...spends)) / mean < 0.05
  })
  const flawlessRun = someSeq(closed, 6, (w) =>
    w.every((c) => c.overLimitDays === 0 && c.days.some((d) => d.hasLimit)),
  )
  const unstoppableRhythm = someSeq(closed, 24, (w) =>
    w.every((c) => c.spendable > 0 && c.remaining >= 0),
  )
  const speedyTracker = longestTrueRun(sameDaySpendFlags) >= 30
  const frequentUser = [...isoWeeks.values()].some(
    (week) => week.filter((d) => d.activity).length >= 5,
  )
  const habitualTracker = [...months.values()].some(
    (month) => month.filter((d) => d.activity).length >= 20,
  )
  const dailyHabit = longestTrueRun(activityFlags) >= 100

  let recoveryGrandmaster = 0
  for (let i = 0; i < days.length; i++) {
    if (!days[i]!.severeOver) continue
    if (days[i + 1]?.spend <= 0) recoveryGrandmaster += 1
  }

  const budgetedReward = bought.some((wish) => {
    const key = (wish.boughtAt ?? '').slice(0, 10)
    const day = days.find((d) => d.date === key)
    return Boolean(day?.underLimit)
  })
  const calculatedSplurge = bought.some((wish) => {
    const key = (wish.boughtAt ?? '').slice(0, 10)
    const cycle = cycleAt(cycles, key)
    if (!cycle || cycle.spendable <= 0) return false
    const through = sum(
      cycle.days.filter((d) => d.date <= key).map((d) => d.spend),
    )
    return cycle.spendable - through >= wish.amount
  })
  const purityReward = bought.some((wish) => {
    const key = (wish.boughtAt ?? '').slice(0, 10)
    const idx = days.findIndex((d) => d.date === key)
    if (idx < 3) return false
    const prior = days.slice(idx - 3, idx)
    return prior.every((d) => d.spend <= 0)
  })

  const items: Achievement[] = [
    // Category 1 — Daily discipline
    a('under-the-line', 'Under the Line', 'Finished a calendar day at or below your daily spending limit', 1, 'discipline', days.some((d) => d.underLimit)),
    a('first-pinch', 'First Pinch', 'Stayed at least 20% under your daily limit for the day', 1, 'discipline', days.some((d) => d.hasLimit && d.spend <= d.limit * 0.8)),
    a('clean-sheet', 'Clean Sheet', 'Logged all expenses for the day before midnight', 1, 'discipline', days.some((d) => d.spendCount > 0 && d.sameDayLogged)),
    a('early-bird-budget', 'Early Bird Budget', 'Had no expenses logged before 12:00 PM', 1, 'discipline', days.some((d) => d.spendCount > 0 && d.firstHour != null && d.firstHour >= 12)),
    a('single-item-day', 'Single Item Day', 'Logged only 1 transaction in an entire calendar day', 1, 'discipline', days.some((d) => d.spendCount === 1)),
    a('limit-mindset', 'Limit Mindset', 'Set your daily limit for the very first time', 1, 'discipline', slices.some((s) => s.dailyLimit > 0) || (data.budget?.dailyLimit ?? 0) > 0),
    a('evening-check-in', 'Evening Check-In', 'Reviewed your daily remaining budget after 8:00 PM', 1, 'discipline', days.some((d) => d.lastHour != null && d.lastHour >= 20)),
    a('under-target', 'Under Target', 'Kept daily spending within 50% of the daily allowance', 1, 'discipline', days.some((d) => d.hasLimit && d.spend <= d.limit * 0.5)),
    a('no-impulse', 'No Impulse', 'Logged a purchase under ₮1,000 without exceeding daily limit', 1, 'discipline', days.some((d) => d.underLimit && d.minPurchase != null && d.minPurchase < 1_000)),
    a('budget-aware', 'Budget Aware', 'Ended the day within ₮500 of your daily limit', 1, 'discipline', days.some((d) => d.underLimit && d.remaining <= 500)),
    a('five-day-shield', 'Five-Day Shield', 'Maintained spending under the daily limit for 5 consecutive days', 2, 'discipline', longestUnder >= 5),
    a('perfect-ten', 'Perfect Ten', 'Kept daily spending below your limit for 10 consecutive days', 2, 'discipline', longestUnder >= 10),
    a('half-price-day', 'Half-Price Day', 'Spent less than 50% of your daily limit on a regular weekday', 2, 'discipline', days.some((d) => d.weekday >= 1 && d.weekday <= 5 && d.hasLimit && d.spend < d.limit * 0.5)),
    a('weekend-warrior', 'Weekend Warrior', 'Stayed strictly under daily limit on both Saturday and Sunday', 2, 'discipline', weekendWarrior),
    a('mid-week-steady', 'Mid-Week Steady', 'Spent under 70% of limit on Tuesday, Wednesday, and Thursday', 2, 'discipline', midWeekSteady),
    a('friday-fortitude', 'Friday Fortitude', 'Kept Friday spending completely under the daily limit', 2, 'discipline', days.some((d) => d.weekday === 5 && d.underLimit)),
    a('precision-spender', 'Precision Spender', 'Finished a day with less than 5% allowance remaining, but not over', 2, 'discipline', days.some((d) => d.underLimit && d.remaining > 0 && d.remaining < d.limit * 0.05)),
    a('two-weeks-solid', 'Two Weeks Solid', '14 consecutive days without breaching your daily limit', 2, 'discipline', longestUnder >= 14),
    a('consistent-control', 'Consistent Control', 'Kept daily spending under limit for 20 total days in a single cycle', 2, 'discipline', cycles.some((c) => c.underLimitDays >= 20)),
    a('budget-cushion', 'Budget Cushion', 'Saved at least 30% of total daily limits combined across one week', 2, 'discipline', budgetCushion),
    a('iron-fortitude', 'Iron Fortitude', '30 consecutive days without ever exceeding your daily limit', 3, 'discipline', longestUnder >= 30),
    a('flawless-month', 'Flawless Month', 'Finished an entire calendar month without a single limit breach', 3, 'discipline', flawlessMonth),
    a('ultra-efficient', 'Ultra Efficient', 'Kept average daily spend below 60% of daily limit across a full cycle', 3, 'discipline', closed.some((c) => c.dailyLimit > 0 && c.days.length > 0 && c.spend / c.days.length < c.dailyLimit * 0.6)),
    a('quarterly-discipline', 'Quarterly Discipline', 'Exceeded daily limit fewer than 3 times in 90 days', 3, 'discipline', quarterlyDiscipline),
    a('unbreakable', 'Unbreakable', '60 consecutive days under daily limit', 3, 'discipline', longestUnder >= 60),

    // Category 2 — Recovery & zero days
    a('quiet-day', 'Quiet Day', 'A calendar day at ₮0 spent', 1, 'recovery', days.some((d) => d.spend <= 0)),
    a('quick-reset', 'Quick Reset', 'Logged a ₮0 day immediately after going over your daily limit', 1, 'recovery', someSeq(days, 2, (w) => w[0]!.overLimit && w[1]!.spend <= 0)),
    a('first-bounce-back', 'First Bounce Back', 'Cleared a spending warning with 1 day of ₮0 spend', 1, 'recovery', someSeq(days, 2, (w) => w[0]!.overLimit && w[1]!.spend <= 0)),
    a('sunday-chill', 'Sunday Chill', 'Achieved a ₮0 spend day on a Sunday', 1, 'recovery', days.some((d) => d.weekday === 0 && d.spend <= 0)),
    a('no-cash-tuesday', 'No Cash Tuesday', 'Achieved a ₮0 spend day on a Tuesday', 1, 'recovery', days.some((d) => d.weekday === 2 && d.spend <= 0)),
    a('fast-recovery', 'Fast Recovery', 'Resolved an over-limit warning within 24 hours', 1, 'recovery', someSeq(days, 2, (w) => w[0]!.overLimit && w[1]!.spend <= 0)),
    a('zero-start', 'Zero Start', 'Started a brand-new cycle with a ₮0 day', 1, 'recovery', cycles.some((c) => (c.days[0]?.spend ?? -1) === 0)),
    a('planned-pause', 'Planned Pause', 'Logged a ₮0 day intentionally without prior warning', 1, 'recovery', someSeq(days, 2, (w) => !w[0]!.overLimit && w[1]!.spend <= 0 && w[1]!.spendCount === 0)),
    a('three-quiet-days', 'Three Quiet Days', '3 days in a row at ₮0 spend', 2, 'recovery', longestZero >= 3),
    a('half-quiet', 'Half Quiet', 'At least half of all tracked days in a cycle were ₮0', 2, 'recovery', cycles.some((c) => c.days.length >= 2 && c.zeroDays / c.days.length >= 0.5)),
    a('zero-weekend', 'Zero Weekend', 'Both Saturday and Sunday spent at ₮0', 2, 'recovery', zeroWeekend),
    a('double-recovery', 'Double Recovery', 'Resolved a severe over-limit penalty with 2 consecutive ₮0 days', 2, 'recovery', someSeq(days, 3, (w) => w[0]!.severeOver && w[1]!.spend <= 0 && w[2]!.spend <= 0)),
    a('five-zeroes', 'Five Zeroes', 'Accumulated 5 total ₮0 spending days within a single cycle', 2, 'recovery', cycles.some((c) => c.zeroDays >= 5)),
    a('ten-zeroes', 'Ten Zeroes', 'Accumulated 10 total ₮0 spending days within a single cycle', 2, 'recovery', cycles.some((c) => c.zeroDays >= 10)),
    a('mid-week-silence', 'Mid-Week Silence', 'Wednesday and Thursday spent back-to-back at ₮0', 2, 'recovery', midWeekSilence),
    a('pantry-raid', 'Pantry Raid', '3 non-consecutive ₮0 days in a single calendar week', 2, 'recovery', pantryRaid),
    a('zero-week', 'Zero Week', '7 consecutive days in a row at ₮0 spent', 2, 'recovery', longestZero >= 7),
    a('zero-hero', 'Zero Hero', 'Achieved 15 total ₮0 spending days within a single cycle', 3, 'recovery', cycles.some((c) => c.zeroDays >= 15)),
    a('monk-mode', 'Monk Mode', '10 consecutive days in a row at ₮0 spent', 3, 'recovery', longestZero >= 10),
    a('fortress-of-solitude', 'Fortress of Solitude', '14 consecutive days in a row at ₮0 spent', 3, 'recovery', longestZero >= 14),
    a('recovery-grandmaster', 'Recovery Grandmaster', 'Successfully recovered from 5 severe limit breaches across your history', 3, 'recovery', recoveryGrandmaster >= 5),
    a('half-month-freeze', 'Half-Month Freeze', '15 total ₮0 days in a single calendar month', 3, 'recovery', halfMonthFreeze),

    // Category 3 — Self-tax
    a('tax-collector', 'Tax Collector', 'Paid your first 15% self-tax entry into the pot', 1, 'self-tax', taxPaid > 0),
    a('under-the-pot', 'Under the Pot', 'Finished a cycle below the self-tax planning pot limit', 1, 'self-tax', closed.some((c) => c.spendable > 0 && c.spend < c.spendable)),
    a('pot-seedling', 'Pot Seedling', 'Accumulated ₮1,000 in your self-tax pot', 1, 'self-tax', taxGenerated >= 1_000),
    a('first-tithe', 'First Tithe', 'Taxed yourself ₮5,000 across multiple entries', 1, 'self-tax', taxGenerated >= 5_000 && spendRows.length >= 2),
    a('tax-machine', 'Tax Machine', 'Logged 10 transactions that generated self-tax', 1, 'self-tax', spendRows.length >= 10),
    a('pot-growth', 'Pot Growth', 'Reached ₮10,000 total accumulated self-tax pot', 1, 'self-tax', taxGenerated >= 10_000),
    a('micro-saver', 'Micro Saver', 'Generated at least ₮100 self-tax from a single day\'s spending', 1, 'self-tax', days.some((d) => d.taxGenerated >= 100)),
    a('heavy-taxpayer', 'Heavy Taxpayer', 'Accumulated ₮50,000 in your self-tax pot', 2, 'self-tax', taxGenerated >= 50_000),
    a('six-figure-pot', 'Six-Figure Pot', 'Reached ₮100,000 total in your self-tax pot', 2, 'self-tax', taxGenerated >= 100_000),
    a('tax-collector-ii', 'Tax Collector II', 'Logged 100 individual self-tax automated additions', 2, 'self-tax', spendRows.length >= 100),
    a('half-million-taxed', 'Half-Million Taxed', 'Accumulated ₮500,000 total in your self-tax pot over time', 2, 'self-tax', taxGenerated >= 500_000),
    a('consistent-tithe', 'Consistent Tithe', 'Accumulated at least ₮20,000 in self-tax for 3 consecutive cycles', 2, 'self-tax', consistentTithe),
    a('tax-milestone', 'Tax Milestone', 'Generated over ₮10,000 in self-tax in a single week', 2, 'self-tax', taxWeek),
    a('million-taxed', 'Million Taxed', 'Accumulated ₮1,000,000 total in your self-tax pot', 3, 'self-tax', taxGenerated >= 1_000_000),
    a('tax-titan', 'Tax Titan', 'Accumulated ₮5,000,000 total in your self-tax pot', 3, 'self-tax', taxGenerated >= 5_000_000),
    a('self-reliant', 'Self-Reliant', 'Generated a self-tax pot equal to 20% of your total cycle budget', 3, 'self-tax', cycles.some((c) => c.spendable > 0 && c.taxGenerated >= c.spendable * 0.2)),
    a('tax-mastermind', 'Tax Mastermind', 'Generated over ₮10,000,000 total in lifetime self-tax pot accumulation', 3, 'self-tax', taxGenerated >= 10_000_000),

    // Category 4 — Savings
    a('sent-to-savings', 'Sent to Savings', 'Made your first official savings transfer from the 15% pot', 1, 'savings', totalSaved > 0),
    a('first-deposit', 'First Deposit', 'Transferred 10% of cycle balance directly into long-term savings', 1, 'savings', cycles.some((c) => c.cycleStartSavings)),
    a('savings-starter', 'Savings Starter', 'Parked ₮10,000 into savings in a single transfer', 1, 'savings', savingsRows.some((e) => e.amount >= 10_000)),
    a('parked-and-locked', 'Parked & Locked', 'Successfully closed 1 cycle savings transfer', 1, 'savings', closed.some((c) => c.saved > 0)),
    a('savings-habit', 'Savings Habit', 'Transferred savings balance at the end of 2 consecutive cycles', 1, 'savings', consecutiveSavings >= 2),
    a('million-parked', 'Million Parked', '₮1,000,000 sent to savings in total', 2, 'savings', totalSaved >= 1_000_000),
    a('five-million-parked', 'Five Million Parked', '₮5,000,000 sent to savings in total', 2, 'savings', totalSaved >= 5_000_000),
    a('triple-sweep', 'Triple Sweep', 'Completed savings transfers for 3 consecutive cycles', 2, 'savings', consecutiveSavings >= 3),
    a('quarterly-sweeper', 'Quarterly Sweeper', 'Completed savings transfers across 6 consecutive cycles', 2, 'savings', consecutiveSavings >= 6),
    a('high-yield-cycle', 'High-Yield Cycle', 'Sent over 15% of total starting balance to savings in a single cycle', 2, 'savings', cycles.some((c) => c.salary > 0 && c.saved > c.salary * 0.15)),
    a('pot-sweeper', 'Pot Sweeper', 'Emptied 100% of the self-tax pot into savings at cycle close', 2, 'savings', cycles.some((c) => c.cycleStartSelfTax)),
    a('ten-million-parked', 'Ten Million Parked', '₮10,000,000 sent to savings in total', 3, 'savings', totalSaved >= 10_000_000),
    a('fifty-million-vault', 'Fifty Million Vault', '₮50,000,000 sent to savings in total', 3, 'savings', totalSaved >= 50_000_000),
    a('unbroken-vault', 'Unbroken Vault', 'Completed automated 10% savings transfers for 12 consecutive cycles', 3, 'savings', consecutiveSavings >= 12),
    a('wealth-builder', 'Wealth Builder', 'Total lifetime savings transfers exceeded 25% of all income logged', 3, 'savings', totalSalary > 0 && totalSaved > totalSalary * 0.25),
    a('centurion-saver', 'Centurion Saver', 'Made 100 separate savings transfers', 3, 'savings', savingsRows.length >= 100),

    // Category 5 — Cycles
    a('cycle-closed', 'Cycle Closed', 'Archived the first payday window / cycle', 1, 'cycles', closed.length >= 1),
    a('three-paydays', 'Three Paydays', 'Closed 3 spending cycles', 1, 'cycles', closed.length >= 3),
    a('clean-finish', 'Clean Finish', 'Finished a cycle without carrying over negative debt/penalty', 1, 'cycles', closed.some((c) => c.spendable > 0 && c.remaining >= 0)),
    a('cycle-pioneer', 'Cycle Pioneer', 'Set up custom cycle duration and starting balance', 1, 'cycles', cycles.some((c) => c.hasCustomSetup)),
    a('positive-surplus', 'Positive Surplus', 'Finished a cycle with remaining spending balance (>₮0)', 1, 'cycles', closed.some((c) => c.remaining > 0)),
    a('budget-balance', 'Budget Balance', 'Spent within 90% of your allocated cycle balance', 1, 'cycles', closed.some((c) => c.spendable > 0 && c.spend <= c.spendable * 0.9)),
    a('halfway-safe', 'Halfway Safe', 'Reached halfway mark of a cycle with >55% balance remaining', 2, 'cycles', cycles.some((c) => c.halfwayRemainingPct != null && c.halfwayRemainingPct > 0.55)),
    a('six-cycles-strong', 'Six Cycles Strong', 'Closed 6 consecutive spending cycles', 2, 'cycles', closed.length >= 6),
    a('cycle-survivor', 'Cycle Survivor', 'Ended a cycle with less than 2% allowance remaining without going broke', 2, 'cycles', closed.some((c) => c.spendable > 0 && c.remaining > 0 && c.remaining < c.spendable * 0.02)),
    a('surplus-saver', 'Surplus Saver', 'Left over 20% of cycle balance unspent at cycle close', 2, 'cycles', closed.some((c) => c.spendable > 0 && c.remaining > c.spendable * 0.2)),
    a('stable-rhythm', 'Stable Rhythm', 'Completed 3 consecutive cycles with less than 5% variance in total spend', 2, 'cycles', stableRhythm),
    a('ten-paydays', 'Ten Paydays', 'Successfully archived 10 spending cycles', 2, 'cycles', closed.length >= 10),
    a('year-half-closed', 'Year Half Closed', 'Successfully archived 13 fortnightly / 12 monthly cycles', 2, 'cycles', closed.length >= 12),
    a('master-of-cycles', 'Master of Cycles', 'Completed 25 spending cycles', 3, 'cycles', closed.length >= 25),
    a('fifty-paydays', 'Fifty Paydays', 'Archived 50 spending cycles', 3, 'cycles', closed.length >= 50),
    a('flawless-run', 'Flawless Run', 'Completed 6 consecutive cycles without exceeding any daily limit', 3, 'cycles', flawlessRun),
    a('golden-surplus', 'Golden Surplus', 'Left over 35% of total balance at the end of a cycle', 3, 'cycles', closed.some((c) => c.spendable > 0 && c.remaining > c.spendable * 0.35)),
    a('unstoppable-rhythm', 'Unstoppable Rhythm', 'Archived 24 consecutive cycles without a single budget deficit', 3, 'cycles', unstoppableRhythm),

    // Category 6 — Logging
    a('on-the-books', 'On the Books', 'Logged the very first spend entry', 1, 'logging', spendRows.length >= 1),
    a('ten-receipts', 'Ten Receipts', '10 total spending entries logged', 1, 'logging', spendRows.length >= 10),
    a('fifty-receipts', 'Fifty Receipts', '50 total spending entries logged', 1, 'logging', spendRows.length >= 50),
    a('categorized', 'Categorized', 'Added category tag to 10 spending entries', 1, 'logging', spendRows.length >= 10),
    a('detail-oriented', 'Detail Oriented', 'Added notes/descriptions to 15 entries', 1, 'logging', spendRows.filter((e) => e.note.trim().length > 0).length >= 15),
    a('triple-log', 'Triple Log', 'Logged 3 separate items on a single day', 1, 'logging', maxSameDayLogs >= 3),
    a('night-owl-log', 'Night Owl Log', 'Logged an expense past 11:00 PM', 1, 'logging', days.some((d) => d.lastHour != null && d.lastHour >= 23)),
    a('hundred-receipts', 'Hundred Receipts', '100 spending entries logged', 2, 'logging', spendRows.length >= 100),
    a('quarter-k-club', 'Quarter-K Club', '250 spending entries logged', 2, 'logging', spendRows.length >= 250),
    a('speedy-tracker', 'Speedy Tracker', 'Logged expenses on the same day they occurred for 30 straight days', 2, 'logging', speedyTracker),
    a('category-master', 'Category Master', 'Logged expenses across 8 unique spending categories', 2, 'logging', uniqueCategories >= 8),
    a('five-hundred-logs', 'Five Hundred Logs', '500 total spending entries logged', 2, 'logging', spendRows.length >= 500),
    a('super-logger', 'Super Logger', 'Logged 10 expenses in a single day within daily limit', 2, 'logging', days.some((d) => d.spendCount >= 10 && d.underLimit)),
    a('thousand-receipts', 'Thousand Receipts', '1,000 total spending entries logged', 3, 'logging', spendRows.length >= 1_000),
    a('archivist', 'Archivist', '2,500 total spending entries logged', 3, 'logging', spendRows.length >= 2_500),
    a('flawless-tracking', 'Flawless Tracking', 'Logged at least 1 expense or ₮0 day for 100 consecutive days', 3, 'logging', days.length >= 100),
    a('master-historian', 'Master Historian', '5,000 total lifetime entries logged', 3, 'logging', spendRows.length >= 5_000),

    // Category 7 — Wishlist
    a('wishlist-created', 'Wishlist Created', 'Added your first item to the wishlist', 1, 'wishlist', wishes.length >= 1),
    a('got-it', 'Got It', 'Marked a wishlist item as bought', 1, 'wishlist', bought.length >= 1),
    a('dreaming-big', 'Dreaming Big', 'Had 3 items saved on your wishlist simultaneously', 1, 'wishlist', maxSimultaneousWishes(wishes, now) >= 3),
    a('budgeted-reward', 'Budgeted Reward', 'Purchased a wishlist item while staying strictly under daily limit', 1, 'wishlist', budgetedReward),
    a('first-patience', 'First Patience', 'Kept an item on wishlist for 7 days before buying', 1, 'wishlist', maxBoughtWait >= 7),
    a('delayed-gratification', 'Delayed Gratification', 'Kept an item on wishlist for 30 days before buying', 2, 'wishlist', maxBoughtWait >= 30),
    a('triple-reward', 'Triple Reward', 'Bought 3 wishlist items across different cycles', 2, 'wishlist', boughtCycleIds.size >= 3),
    a('calculated-splurge', 'Calculated Splurge', 'Bought a wishlist item entirely funded by cycle balance surplus', 2, 'wishlist', calculatedSplurge),
    a('clean-wishlist', 'Clean Wishlist', 'Fully cleared 5 items from wishlist by purchasing or deleting unnecessary ones', 2, 'wishlist', bought.length >= 5),
    a('wisdom-purchase', 'Wisdom Purchase', 'Deleted an item from wishlist after 14 days, realizing you didn\'t need it', 2, 'wishlist', false),
    a('patience-of-steel', 'Patience of Steel', 'Kept an item on wishlist for 90 days before making the purchase', 3, 'wishlist', maxBoughtWait >= 90),
    a('wishlist-collector', 'Wishlist Collector', 'Marked 15 wishlist items as bought over time', 3, 'wishlist', bought.length >= 15),
    a('purity-reward', 'Purity Reward', 'Bought a major wishlist item only after a flawless ₮0 streak recovery', 3, 'wishlist', purityReward),

    // Category 8 — Longevity
    a('week-one', 'Week One', '7 calendar days since the first log', 1, 'longevity', days.length >= 7),
    a('a-month-in', 'A Month In', '30 calendar days since the first log', 1, 'longevity', days.length >= 30),
    a('ten-million-in', 'Ten Million In', '₮10,000,000 logged as starting balances over time', 1, 'longevity', totalSalary >= 10_000_000),
    a('frequent-user', 'Frequent User', 'Opened and logged entries 5 days in a week', 1, 'longevity', frequentUser),
    a('quarter-year', 'Quarter Year', '90 calendar days active in the app', 2, 'longevity', days.length >= 90),
    a('half-year', 'Half Year', '180 calendar days active in the app', 2, 'longevity', days.length >= 180),
    a('fifty-million-logged', 'Fifty Million Logged', '₮50,000,000 logged as cumulative cycle balances', 2, 'longevity', totalSalary >= 50_000_000),
    a('habitual-tracker', 'Habitual Tracker', 'Logged activity in 20 out of 30 days in a month', 2, 'longevity', habitualTracker),
    a('seasoned-veteran', 'Seasoned Veteran', 'Active through 4 changing financial seasons (365 days)', 2, 'longevity', days.length >= 365),
    a('year-one', 'Year One', '365 calendar days active since the first entry', 3, 'longevity', days.length >= 365),
    a('two-years-running', 'Two Years Running', '730 calendar days active', 3, 'longevity', days.length >= 730),
    a('centurion-volume', 'Centurion Volume', '₮100,000,000 total volume managed in app balances', 3, 'longevity', totalSalary >= 100_000_000),
    a('daily-habit', 'Daily Habit', 'Opened and logged in the app for 100 consecutive calendar days', 3, 'longevity', dailyHabit),

    // Category 9 — Secret
    a('precision-landing', 'Precision Landing', 'Finished a cycle with remaining balance between ₮1 and ₮100', 1, 'secret', closed.some((c) => c.remaining >= 1 && c.remaining <= 100), true),
    a('squeaky-clean', 'Squeaky Clean', 'Logged 0 expenses on the first day of a month', 1, 'secret', days.some((d) => d.date.endsWith('-01') && d.spend <= 0), true),
    a('balanced-day', 'Balanced Day', 'Daily spend ended in an exact round number (e.g., ₮50,000)', 1, 'secret', days.some((d) => d.spend > 0 && d.spend % 10_000 === 0), true),
    a('ninja-recovery', 'Ninja Recovery', 'Over-spent by >50% of daily limit, then recovered in 24 hours with a ₮0 day', 2, 'secret', someSeq(days, 2, (w) => w[0]!.severeOver && w[1]!.spend <= 0), true),
    a('double-double', 'Double Double', '2 consecutive ₮0 days followed by 2 days at exactly 50% daily limit', 2, 'secret', someSeq(days, 4, (w) => w[0]!.spend <= 0 && w[1]!.spend <= 0 && halfLimit(w[2]!) && halfLimit(w[3]!)), true),
    a('tax-engine', 'Tax Engine', 'Taxed yourself over ₮50,000 in a single day without going over daily limit', 2, 'secret', days.some((d) => d.taxGenerated > 50_000 && d.underLimit), true),
    a('surplus-pot-combo', 'Surplus Pot Combo', 'Transferred both surplus balance AND 15% pot to savings on cycle end', 2, 'secret', cycles.some((c) => c.cycleStartSavings && c.cycleStartSelfTax), true),
    a('perfect-storm', 'The Perfect Storm', 'Ended cycle with >20% surplus, 10+ ₮0 days, and 0 over-limit warnings', 3, 'secret', closed.some((c) => c.spendable > 0 && c.remaining > c.spendable * 0.2 && c.zeroDays >= 10 && c.overLimitDays === 0), true),
    a('financial-zen', 'Financial Zen', 'Maintained a 30-day streak of under-limit spending while saving 15%+ to pot', 3, 'secret', longestUnder >= 30 && cycles.some((c) => c.salary > 0 && c.saved >= c.salary * 0.15), true),
  ]

  return items
}
