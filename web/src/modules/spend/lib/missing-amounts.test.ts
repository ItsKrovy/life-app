import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData, type AppData } from '../types'
import { normalizeAppData } from './appData'
import { applyBankBalance } from './apply-expense'
import { applyNewBalance } from './archive'
import { buildLifetimeCache, parseLifetimeCache } from './lifetime-cache'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { applySms } from './sms'
import { survivalSnapshot } from './revenue'
import { resetSpendWindow, restoreSpendWindow } from './reset-window'

const now = new Date('2026-09-10T12:00:00Z')
function cycle(): AppData {
  return applyNewBalance(createDefaultAppData(), {
    amount: 100_000, endDate: '2026-09-30', saveThisMonth: false, now,
  })
}
function sms(amount: number, balance: number, remarks = 'SHOP', credited = false) {
  return `110*****02 has been ${credited ? 'credited' : 'debited'} with ${amount.toFixed(2)}. Date: 2026-09-10. Remarks: ${remarks} Balance: ${balance.toFixed(2)},`
}

test('fees accumulate once as each new SMS reveals them, without becoming expenses or tax', () => {
  const firstMessage = sms(8_000, 91_950)
  const first = applySms(cycle(), firstMessage, now)
  const second = applySms(first.data, sms(10_000, 81_850), now)
  const third = applySms(second.data, sms(20_000, 61_650), now)
  assert.equal(first.data.missingAmounts, 50)
  assert.equal(second.data.missingAmounts, 150)
  assert.equal(third.data.missingAmounts, 350)
  const saved = normalizeAppData(JSON.parse(JSON.stringify(third.data)))
  assert.deepEqual(saved.bankTransactions?.map(row => row.missingAmount), [200, 100, 50])
  const snapshot = buildMobileSnapshot({ spend: saved, now })
  assert.deepEqual(snapshot.spend.transactions.map(row => row.bank?.missingAmount), [200, 100, 50])
  assert.ok(!('transactions' in buildRealtimePayload(snapshot).spend))
  assert.equal(applySms(saved, firstMessage, now).data.bankTransactions?.length, 3)
  assert.equal(applySms(saved, sms(8_000, 53_650), now).transaction?.missingAmount, undefined)
  const delayed = applySms(saved, sms(8_000, 1), now, null, '2026-09-10T10:00:00Z')
  assert.equal(delayed.transaction?.missingAmount, undefined)
  assert.equal(delayed.data.missingAmounts, 350)
  assert.equal(third.data.expenses.length, 3)
  assert.equal(third.data.selfTax.accrued, 0)
  assert.equal(survivalSnapshot(third.data.revenue, third.data.expenses, now).remaining, 61_650)
  assert.equal(applySms(third.data, firstMessage, now).data.missingAmounts, 350)
  assert.equal(applySms(third.data, sms(8_000, 53_650), now).data.missingAmounts, 350)
})

test('known outgoing transfers and ignored or paused debits contribute only their unexplained difference', () => {
  for (const remarks of ['OORIIN DANS KHOOR', 'to savings', 'MONPAPOS']) {
    const next = applySms(cycle(), sms(10_000, 89_900, remarks), now)
    assert.equal(next.data.missingAmounts, 100, remarks)
  }
  const paused = cycle()
  paused.settings.trackingEnabled = false
  const result = applySms(paused, sms(10_000, 89_800), now)
  assert.equal(result.data.missingAmounts, 200)
  assert.equal(result.transaction?.missingAmount, 200)
  assert.equal(result.data.expenses.length, 0)
})

test('previously logged reserved bills and self-tax payments are not deducted twice', () => {
  const reserved = cycle()
  reserved.expenses = [{ id: 'bill', amount: 10_000, category: 'bills', kind: 'reserved', note: 'SHOP', date: '2026-09-10', createdAt: now.toISOString() }]
  assert.equal(applySms(reserved, sms(10_000, 89_950), now).data.missingAmounts, 50)
  const tax = cycle()
  tax.expenses = [{ ...reserved.expenses[0]!, id: 'tax', category: 'self_tax', kind: 'self_tax' }]
  assert.equal(applySms(tax, sms(10_000, 89_950, 'OORIIN DANS KHOOR'), now).data.missingAmounts, 50)
  assert.equal(applySms(tax, sms(10_000, 89_950, 'to savings'), now).data.missingAmounts, 50)
  const savingAtStart = applyNewBalance(createDefaultAppData(), {
    amount: 100_000, endDate: '2026-09-30', saveThisMonth: true, now,
  })
  assert.equal(applySms(savingAtStart, sms(10_000, 89_950, 'OORIIN DANS KHOOR'), now).data.missingAmounts, 50)
  assert.equal(applySms(savingAtStart, sms(10_000, 89_950, 'to savings'), now).data.missingAmounts, 50)
  const taxable = createDefaultAppData()
  taxable.selfTax.accrued = 10_000
  const taxAtStart = applyNewBalance(taxable, {
    amount: 100_000, endDate: '2026-09-30', saveThisMonth: false, now,
  })
  assert.equal(applySms(taxAtStart, sms(10_000, 89_950, 'OORIIN DANS KHOOR'), now).data.missingAmounts, 50)
})

test('credits reveal fees without counting the incoming money as missing', () => {
  const message = sms(10_000, 109_800, 'CASH BACK', true)
  const result = applySms(cycle(), message, now)
  assert.equal(result.data.missingAmounts, 200)
  assert.equal(applySms(result.data, message, now).data.missingAmounts, 200)
  const salaryReceipt = sms(2_500_000, 2_599_900, 'TRANSFER', true).replace('2026-09-10', '2026-09-22')
  const salary = applySms(cycle(), salaryReceipt, new Date('2026-09-22T12:00:00Z'))
  assert.equal(salary.data.missingAmounts, 100)
  assert.equal(salary.transaction?.missingAmount, 100)
  assert.equal(salary.startedCycle, true)
})

test('new cycles, resets and cloud merges preserve the lifetime counter', () => {
  const current = applySms(cycle(), sms(8_000, 91_950), now).data
  const next = applyNewBalance(current, { amount: 200_000, endDate: '2026-10-01', saveThisMonth: false, now })
  assert.equal(next.missingAmounts, 50)
  assert.equal(applySms(next, sms(8_000, 191_900), now).data.missingAmounts, 150)
  const reset = resetSpendWindow(current, { paydayKeep: 0, now })
  assert.equal(reset.missingAmounts, 50)
  assert.equal(restoreSpendWindow(reset, now).missingAmounts, 50)
  assert.equal(applySms(reset, sms(10_000, 81_850), new Date(now.getTime() + 1)).data.missingAmounts, 150)
  const timestamps = { localUpdatedAt: current.updatedAt, remoteUpdatedAt: current.updatedAt }
  assert.equal(mergeAppData({ base: cycle(), local: current, remote: current, ...timestamps }).missingAmounts, 50)
  assert.equal(mergeAppData({ base: null, local: current, remote: { ...current, missingAmounts: 150 }, ...timestamps }).missingAmounts, 150)
  // Reclassification/planning uses balance retargeting too, but is not a bank observation.
  assert.equal(applyBankBalance(current, 80_000, now).missingAmounts, 50)
})

test('legacy JSON defaults to zero; snapshots and realtime carry the saved counter', () => {
  assert.equal(normalizeAppData({}).missingAmounts, 0)
  for (const value of [-1, Infinity, NaN, '100']) {
    assert.equal(normalizeAppData({ missingAmounts: value }).missingAmounts, 0)
  }
  const data = normalizeAppData({ ...cycle(), missingAmounts: 350 })
  assert.equal(normalizeAppData(JSON.parse(JSON.stringify(data))).missingAmounts, 350)
  const snapshot = buildMobileSnapshot({ spend: data, now })
  assert.equal(snapshot.spend.missingAmounts, 350)
  assert.equal(buildRealtimePayload(snapshot).spend.missingAmounts, 350)
})

test('retired precision and self-tax achievements are removed from saved summaries', () => {
  const cache = buildLifetimeCache(cycle(), now)
  cache.summary.achievements.push(...['no-impulse', 'budget-aware', 'precision-landing', 'tax-collector', 'pot-sweeper', 'tax-engine', 'surplus-pot-combo'].map(id => ({ ...cache.summary.achievements[0]!, id })))
  const parsed = parseLifetimeCache(cache)!
  assert.equal(parsed.summary.achievements.length, 127)
  assert.equal(parsed.summary.achievements.some(item => ['no-impulse', 'budget-aware', 'precision-landing', 'tax-collector', 'pot-sweeper', 'tax-engine', 'surplus-pot-combo'].includes(item.id)), false)
})
