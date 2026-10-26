import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData, type AppData, type CycleArchive, type Expense } from '../types'
import { nowInTimeZone } from '../../../lib/timezone'
import { buildBalanceComparison } from './balance-comparison'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { resetSpendWindow } from './reset-window'

function expense(id: string, amount: number, date: string, extra: Partial<Expense> = {}): Expense {
  return { id, amount, date, category: 'food', note: '', createdAt: `${date}T08:00:00Z`, ...extra }
}

function cycle(start: string, end: string, amount: number, expenses: Expense[] = []): AppData {
  const data = createDefaultAppData()
  return { ...data, expenses, revenue: { payday: 22, setupMode: 'balance', spendFrom: start, endDate: end,
    entries: [{ id: start, amount, receivedOn: start, createdAt: `${start}T00:00:00Z` }] } }
}

function archive(data: AppData): CycleArchive {
  return { id: data.revenue.entries[0]!.id, archivedAt: `${data.revenue.endDate}T16:00:00Z`,
    revenue: data.revenue, expenses: data.expenses, loans: [], selfTax: data.selfTax, budget: data.budget }
}

function example(): AppData {
  const past = cycle('2026-09-22', '2026-10-23', 2_000_000, [
    expense('before', 100_000, '2026-09-24'),
    expense('on-date', 175_000, '2026-09-26'),
    expense('after', 500_000, '2026-10-01'),
  ])
  return { ...cycle('2026-10-24', '2026-11-22', 2_000_000, [expense('today', 475_000, '2026-10-26')]),
    archives: [archive(past)] }
}

test('calendar lookback includes that day, excludes later expenses, and never changes accounts', () => {
  const data = example()
  const before = structuredClone(data)
  const result = buildBalanceComparison(data, new Date(2026, 9, 26, 12))
  assert.equal(result.currentBalance, 1_525_000)
  assert.equal(result.sameDateLastMonth.date, '2026-09-26')
  assert.equal(result.sameDateLastMonth.balance, 1_725_000)
  assert.equal(result.sameDateLastMonth.gap, 200_000)
  assert.equal(result.sameDateLastMonth.zeroSpendDays, 3)
  assert.equal(result.sameDateLastMonth.exceedsCycle, false)
  assert.deepEqual(data, before)
})

test('cycle comparison follows elapsed days in irregular cycles, across years and gaps', () => {
  const data = example()
  const result = buildBalanceComparison(data, new Date(2026, 9, 26))
  assert.equal(result.previousCycleDay.date, '2026-09-24')
  assert.equal(result.previousCycleDay.cycleDay, 3)
  assert.equal(result.previousCycleDay.balance, 1_900_000)

  const january = { ...cycle('2026-12-31', '2027-01-22', 800_000), archives: data.archives }
  const next = buildBalanceComparison(january, new Date(2027, 0, 2))
  assert.equal(next.previousCycleDay.date, '2026-09-24')
  assert.equal(next.previousCycleDay.cycleDay, 3)
  assert.equal(next.sameDateLastMonth.status, 'no_history')
})

test('shorter cycles have no invented extra days, and early payday closes the old cycle', () => {
  const data = { ...cycle('2026-10-01', '2026-11-01', 500_000),
    archives: [archive(cycle('2026-09-22', '2026-10-23', 700_000))] }
  const result = buildBalanceComparison(data, new Date(2026, 9, 26))
  assert.equal(result.previousCycleDay.status, 'shorter_cycle')
  assert.equal(result.previousCycleDay.cycleEnd, '2026-09-30')
  assert.equal(result.previousCycleDay.cycleDay, 26)
  assert.equal(result.previousCycleDay.balance, null)
})

test('month-end fallback is explicit, handles leap years and January rollover', () => {
  for (const [today, start, end, expected] of [
    ['2026-03-31', '2026-02-01', '2026-04-01', '2026-02-28'],
    ['2024-03-31', '2024-02-01', '2024-04-01', '2024-02-29'],
    ['2027-01-26', '2026-12-01', '2027-02-01', '2026-12-26'],
  ]) {
    const result = buildBalanceComparison(cycle(start!, end!, 500_000), new Date(`${today}T12:00:00`))
    assert.equal(result.sameDateLastMonth.date, expected)
    assert.equal(result.sameDateLastMonth.status, 'available')
    assert.equal(result.sameDateLastMonth.monthEndAdjusted, today!.endsWith('31'))
  }
})

test('gaps, first cycles, expired cycles, and daily-only setups do not imply a zero balance', () => {
  const data = cycle('2026-10-24', '2026-11-22', 2_000_000)
  const first = buildBalanceComparison(data, new Date(2026, 9, 26))
  assert.equal(first.sameDateLastMonth.status, 'no_history')
  assert.equal(first.previousCycleDay.balance, null)
  const expired = buildBalanceComparison(data, new Date(2026, 10, 23))
  assert.equal(expired.currentBalance, null)
  assert.equal(expired.sameDateLastMonth.status, 'no_active_cycle')
  const dailyOnly = createDefaultAppData()
  dailyOnly.revenue.setupMode = 'daily_default'
  assert.equal(buildBalanceComparison(dailyOnly).currentBalance, null)
})

test('each saved cycle applies its own savings, self-tax, keep and cash debits once', () => {
  const past = cycle('2026-09-01', '2026-09-30', 1_000_000, [
    expense('spend', 50_000, '2026-09-10'),
    expense('refund', 25_000, '2026-09-20', { refundedAt: '2026-10-01T00:00:00Z' }),
    expense('bill', 20_000, '2026-09-21', { kind: 'reserved' }),
    expense('savings', 100_000, '2026-09-01', { category: 'savings', kind: 'savings' }),
    expense('tax', 30_000, '2026-09-01', { category: 'self_tax', kind: 'self_tax' }),
  ])
  past.revenue = { ...past.revenue, saveThisMonth: true, savePercent: 10, selfTaxDeducted: 30_000, paydayKeep: 50_000 }
  const data = { ...cycle('2026-10-01', '2026-10-31', 500_000), archives: [archive(past)] }
  const result = buildBalanceComparison(data, new Date(2026, 9, 26))
  assert.equal(result.sameDateLastMonth.balance, 725_000)
  assert.equal(result.sameDateLastMonth.exceedsCycle, true)
  assert.equal(result.fullDaysLeft, 5)
})

test('resets retain cycle alignment but do not fabricate pre-reset balances', () => {
  const original = { ...cycle('2026-10-01', '2026-11-30', 2_000_000, [expense('spent', 200_000, '2026-10-10')]),
    archives: [archive(cycle('2026-08-01', '2026-09-30', 2_000_000))] }
  const reset = resetSpendWindow(original, { paydayKeep: 100_000, now: new Date(2026, 10, 1) })
  const result = buildBalanceComparison(reset, new Date(2026, 10, 2))
  assert.equal(result.sameDateLastMonth.status, 'before_reset')
  assert.equal(result.previousCycleDay.cycleDay, 33)
  assert.equal(result.previousCycleDay.date, '2026-09-02')
  assert.equal(result.currentBalance, 1_700_000)
})

test('positive, equal, zero and negative balances keep the direction and never promise new cash', () => {
  const data = example()
  for (const [amount, expectedGap, days] of [
    [2_200_000, 0, 0],
    [2_300_000, -100_000, 0],
    [0, 2_200_000, null],
  ] as const) {
    data.revenue.entries[0]!.amount = amount
    const point = buildBalanceComparison(data, new Date(2026, 9, 26)).sameDateLastMonth
    assert.equal(point.gap, expectedGap)
    assert.equal(point.zeroSpendDays, days)
  }
})

test('old dates never use a later balance entry and archive order does not choose the wrong cycle', () => {
  const data = example()
  const newer = archive(cycle('2026-09-25', '2026-10-23', 3_000_000))
  data.archives.push(newer)
  const result = buildBalanceComparison(data, new Date(2026, 9, 26))
  assert.equal(result.sameDateLastMonth.balance, 3_000_000)
  assert.equal(result.previousCycleDay.date, '2026-09-27')
  newer.revenue.entries[0]!.receivedOn = '2026-09-27'
  assert.equal(buildBalanceComparison(data, new Date(2026, 9, 26)).sameDateLastMonth.status, 'no_history')
})

test('authenticated snapshots share web calculations without enlarging compact Pusher events', () => {
  const data = example()
  const instant = new Date('2026-10-25T16:30:00Z')
  const now = nowInTimeZone('Asia/Ulaanbaatar', instant)
  const snapshot = buildMobileSnapshot({ spend: data, now })
  assert.deepEqual(snapshot.spend.balanceComparison, buildBalanceComparison(data, now))
  assert.equal(snapshot.spend.balanceComparison.today, '2026-10-26')
  const compact = buildRealtimePayload(snapshot)
  assert.equal('balanceComparison' in compact.spend, false)
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 10_000)
})
