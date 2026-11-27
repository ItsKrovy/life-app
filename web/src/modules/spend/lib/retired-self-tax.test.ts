import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDefaultAppData, type AppData } from '../types'
import { normalizeAppData } from './appData'
import { addExpense } from './apply-expense'
import { applyNewBalance } from './archive'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { applySms } from './sms'
import { survivalSnapshot } from './revenue'
import { thisMonthTotal, totalOnDate } from './stats'
import { diffActionLogs, liveCycleLogAmounts } from './action-log'

const now = new Date('2026-10-23T04:00:00Z')
const date = '2026-10-23'
function cycle(): AppData {
  return applyNewBalance(createDefaultAppData(), {
    amount: 1_000_000, endDate: '2026-11-23', saveThisMonth: false, now,
  })
}
const sms = (amount: number, remarks: string, balance: number) =>
  `110*****02 has been debited with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${remarks} Balance: ${balance.toFixed(2)},`
const remaining = (data: AppData) => survivalSnapshot(data.revenue, data.expenses, now).remaining

test('old documents lose unpaid obligations while preserving paid transfers and archived history', () => {
  const old = cycle()
  old.selfTax = { accrued: 277_996, rate: 15 }
  old.revenue.selfTaxDue = 277_996
  old.expenses = [{ id: 'paid', amount: 20_000, category: 'self_tax', kind: 'self_tax',
    note: 'Historical payment', date, createdAt: now.toISOString() }]
  old.archives = [{ id: 'archive', archivedAt: now.toISOString(), expenses: [],
    revenue: { ...old.revenue }, budget: old.budget, loans: [], selfTax: { ...old.selfTax } }]
  const migrated = normalizeAppData(old)
  assert.deepEqual(migrated.selfTax, { accrued: 0, rate: 0 })
  assert.equal(migrated.revenue.selfTaxDue, undefined)
  assert.equal(migrated.revenue.selfTaxDeducted, 20_000)
  assert.equal(remaining(migrated), 980_000)
  assert.equal(totalOnDate(migrated.expenses, now), 0)
  assert.deepEqual(migrated.archives[0].selfTax, old.selfTax)
  assert.equal(normalizeAppData(migrated).revenue.selfTaxDeducted, 20_000)
  assert.equal(diffActionLogs(old, migrated, { source: 'ui' }).some(log => log.type === 'self_tax_cleared'), false)
})

test('manual purchases and SMS never accrue self-tax or publish it to mobile', () => {
  assert.throws(() => addExpense(cycle(), {
    amount: 10_000, category: 'self_tax', note: '', date,
  }, now), /ашиглах боломжгүй болсон/)
  const manual = addExpense(cycle(), { amount: 10_000, category: 'food', note: 'Lunch', date }, now)
  const bank = applySms(manual.data, sms(20_000, 'POS SHOP', 970_000), now)
  assert.deepEqual(bank.data.selfTax, { accrued: 0, rate: 0 })
  assert.ok(bank.data.expenses.every(expense => expense.taxedAmount === undefined))
  assert.equal(totalOnDate(bank.data.expenses, now), 30_000)
  const snapshot = buildMobileSnapshot({ spend: bank.data, now })
  assert.equal('selfTax' in snapshot.spend, false)
  assert.equal('selfTax' in buildRealtimePayload(snapshot).spend, false)
})

test('offline legacy clients cannot restore self-tax during either merge path', () => {
  const base = cycle()
  const local = addExpense(base, { id: 'local', amount: 10_000, category: 'food', note: '', date }, now).data
  const remote = addExpense(base, { id: 'remote', amount: 20_000, category: 'food', note: '', date }, now).data
  remote.selfTax = { accrued: 3000, rate: 15 }
  remote.revenue.selfTaxDue = 5000
  for (const ancestor of [base, null]) {
    const merged = mergeAppData({ base: ancestor, local, remote,
      localUpdatedAt: '2026-10-23T04:00:00Z', remoteUpdatedAt: '2026-10-23T05:00:00Z' })
    assert.deepEqual(merged.selfTax, { accrued: 0, rate: 0 })
    assert.equal(merged.revenue.selfTaxDue, undefined)
    assert.deepEqual(new Set(merged.expenses.map(expense => expense.id)), new Set(['local', 'remote']))
  }
})

test('matching an old pot amount never converts a bank savings transfer to self-tax', () => {
  const base = { ...cycle(), selfTax: { accrued: 277_996, rate: 15 } }
  const message = sms(277_996, 'OORIIN DANS KHOOR', 722_004)
  const bank = applySms(base, message, now)
  assert.equal(bank.expense?.kind, 'savings')
  assert.equal(bank.data.revenue.selfTaxDeducted, undefined)
  assert.equal(remaining(bank.data), 722_004)
  assert.equal(totalOnDate(bank.data.expenses, now), 0)
  assert.equal(applySms(bank.data, message, now).duplicate, true)
  const merchant = applySms(bank.data, sms(277_996, 'POS SHOP', 444_008), now)
  assert.equal(totalOnDate(merchant.data.expenses, now), 277_996)
})

test('legacy manual and SMS duplicates still coalesce once without losing bank evidence', () => {
  const data = cycle()
  data.expenses = [
    { id: 'manual', amount: 277_996, category: 'self_tax', kind: 'self_tax',
      note: 'Self-tax paid to savings', date, createdAt: now.toISOString() },
    { id: 'bank', amount: 277_996, category: 'other', note: 'saving',
      smsKey: 'sms:old-bank', date, createdAt: now.toISOString() },
  ]
  const next = normalizeAppData(data)
  assert.equal(next.expenses.length, 1)
  assert.equal(next.expenses[0].smsKey, 'sms:old-bank')
  assert.equal(next.revenue.selfTaxDeducted, 277_996)
  assert.equal(remaining(next), 722_004)
  assert.equal(normalizeAppData(next).revenue.selfTaxDeducted, 277_996)
})

test('loan payments retain SMS deduplication, bank reconciliation, and non-spending classification', () => {
  const base = cycle()
  const message = sms(100_000, 'MONPAPOS', 900_000)
  const result = applySms(base, message, now)
  assert.equal(result.expense?.kind, 'loan')
  assert.equal(thisMonthTotal(result.data.expenses, now), 0)
  assert.equal(remaining(result.data), 900_000)
  assert.equal(result.data.missingAmounts, 0)
  assert.equal(applySms(result.data, message, now).duplicate, true)
  assert.equal(liveCycleLogAmounts(result.data).spent ?? 0, 0)
  assert.ok(diffActionLogs(base, result.data, { source: 'sms', at: now.toISOString() })
    .some(log => log.title === 'Зээлийн төлбөрийг бүртгэсэн' && !log.amounts?.spent))
})
