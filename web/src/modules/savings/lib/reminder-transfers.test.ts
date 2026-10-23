import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDefaultAppData } from '@/modules/spend/types'
import { applyNewBalance } from '@/modules/spend/lib/archive'
import { applySms } from '@/modules/spend/lib/sms'
import { addExpense } from '@/modules/spend/lib/apply-expense'
import { normalizeAppData } from '@/modules/spend/lib/appData'
import { survivalSnapshot } from '@/modules/spend/lib/revenue'
import { totalOnDate, thisMonthTotal } from '@/modules/spend/lib/stats'
import { mergeAppData } from '@/modules/spend/lib/merge'
import { buildMobileSnapshot } from '@/modules/spend/lib/mobile-snapshot'
import { diffActionLogs, liveCycleLogAmounts } from '@/modules/spend/lib/action-log'
import { createDefaultSettings, normalizePlannerSettings } from './defaults'
import { pendingSavingsReminders, recordSavingsReminder } from './reminders'
import { reconcileRecordedTransfers } from './reminder-transfers'

const now = new Date('2026-10-23T12:00:00Z')
const date = '2026-10-23'
const settings = { ...createDefaultSettings(), reminderStartMonth: '2026-10' }
const sms = (amount = 277_996, remarks = 'saving', balance = 1_000_000 - amount) =>
  `110*****02 has been debited with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${remarks} Balance: ${balance.toFixed(2)},`
function cycle() {
  return applyNewBalance({ ...createDefaultAppData(), selfTax: { accrued: 277_996, rate: 15 } }, {
    amount: 1_000_000, endDate: '2026-11-23', saveThisMonth: false, now,
  })
}
const reminderFor = (data: ReturnType<typeof cycle>) =>
  pendingSavingsReminders(data, settings, now).find((r) => r.kind === 'transfer')!
const remaining = (data: ReturnType<typeof cycle>) => survivalSnapshot(data.revenue, data.expenses, now).remaining

test('confirmation then saving SMS is one transfer, clears the pot and never counts as spending', () => {
  const data = cycle()
  const reminder = reminderFor(data)
  const saved = recordSavingsReminder(settings, reminder, 277_996, date)
  const confirmed = reconcileRecordedTransfers(data, saved, now)
  assert.equal(confirmed.selfTax.accrued, 0)
  assert.equal(remaining(confirmed), 722_004)
  const bank = applySms(confirmed, sms(), now)
  assert.equal(bank.data.expenses.length, 1)
  assert.equal(bank.expense!.id, confirmed.expenses[0].id)
  assert.ok(bank.expense!.smsKey)
  assert.equal(bank.expense!.kind, 'self_tax')
  assert.equal(totalOnDate(bank.data.expenses, now), 0)
  assert.equal(thisMonthTotal(bank.data.expenses, now), 0)
  assert.equal(remaining(bank.data), 722_004)
  assert.equal(bank.data.missingAmounts, 0)
  assert.equal(saved.balance, settings.balance + 277_996)
  assert.equal(applySms(bank.data, sms(), now).duplicate, true)
  assert.equal(reconcileRecordedTransfers(bank.data, saved, now), bank.data)
  const snapshot = buildMobileSnapshot({ spend: bank.data, savings: saved, now })
  assert.equal(snapshot.spend.todayTotal, 0)
  assert.equal(snapshot.spend.selfTax.accrued, 0)
  assert.equal(snapshot.spend.expenses.length, 1)
})

test('saving SMS then confirmation reuses the bank row and deducts cash only once', () => {
  const bank = applySms(cycle(), sms(), now).data
  assert.equal(bank.expenses[0].kind, 'savings')
  assert.equal(bank.selfTax.accrued, 277_996)
  const saved = recordSavingsReminder(settings, reminderFor(bank), 277_996, date)
  const confirmed = reconcileRecordedTransfers(bank, saved, now)
  assert.equal(confirmed.expenses.length, 1)
  assert.equal(confirmed.expenses[0].id, bank.expenses[0].id)
  assert.equal(confirmed.expenses[0].smsKey, bank.expenses[0].smsKey)
  assert.equal(confirmed.selfTax.accrued, 0)
  assert.equal(remaining(confirmed), 722_004)
  assert.equal(confirmed.missingAmounts, 0)
})

test('actual transfer can differ from the pot and preserves spending accrued since the prompt', () => {
  const data = cycle()
  const reminder = reminderFor(data)
  const later = addExpense(data, { amount: 10_000, category: 'food', note: 'Lunch', date }, now).data
  assert.equal(reminderFor(later).suggestedAmount, 277_996)
  const saved = recordSavingsReminder(settings, reminder, 277_000, date)
  const confirmed = reconcileRecordedTransfers(later, saved, now)
  assert.equal(confirmed.selfTax.accrued, 1_500)
  assert.equal(confirmed.expenses[0].amount, 277_000)
  assert.equal(remaining(confirmed), 713_000)
  const bank = applySms(confirmed, sms(277_000, 'saving', 713_000), now).data
  assert.equal(bank.expenses.length, 2)
  assert.equal(bank.selfTax.accrued, 1_500)
  assert.equal(totalOnDate(bank.expenses, now), 10_000)
})

test('a saved Savings receipt completes its Spend operation after reload, exactly once', () => {
  const data = cycle()
  const saved = recordSavingsReminder(settings, reminderFor(data), 277_996, date)
  const reloaded = normalizePlannerSettings(JSON.parse(JSON.stringify(saved)))
  const next = reconcileRecordedTransfers(normalizeAppData(JSON.parse(JSON.stringify(data))), reloaded, now)
  assert.equal(next.selfTax.accrued, 0)
  assert.equal(next.expenses.length, 1)
  assert.equal(reconcileRecordedTransfers(next, reloaded, now), next)
})

test('concurrent confirmations merge once and retain new expenses and self-tax', () => {
  const base = cycle()
  const receipt = recordSavingsReminder(settings, reminderFor(base), 277_996, date)
  const local = addExpense(reconcileRecordedTransfers(base, receipt, now), {
    amount: 10_000, category: 'food', note: 'Lunch', date,
  }, now).data
  const remote = reconcileRecordedTransfers(base, receipt, now)
  const merged = mergeAppData({ base, local, remote,
    localUpdatedAt: '2026-10-23T12:01:00Z', remoteUpdatedAt: '2026-10-23T12:02:00Z' })
  assert.equal(merged.expenses.filter((e) => e.kind === 'self_tax').length, 1)
  assert.equal(merged.selfTax.accrued, 1_500)
  assert.equal(totalOnDate(merged.expenses, now), 10_000)
})

test('concurrent SMS-first and confirmation-first copies merge to one row with bank evidence', () => {
  const base = cycle()
  const receipt = recordSavingsReminder(settings, reminderFor(base), 277_996, date)
  const local = reconcileRecordedTransfers(base, receipt, now)
  const remote = reconcileRecordedTransfers(applySms(base, sms(), now).data, receipt, now)
  const merged = mergeAppData({ base, local, remote,
    localUpdatedAt: '2026-10-23T12:01:00Z', remoteUpdatedAt: '2026-10-23T12:02:00Z' })
  assert.equal(merged.expenses.length, 1)
  assert.ok(merged.expenses[0].smsKey)
  assert.equal(merged.selfTax.accrued, 0)
  assert.equal(remaining(merged), 722_004)
})

test('a concurrent savings SMS and confirmation merge without deducting the bank transfer twice', () => {
  const base = cycle()
  const receipt = recordSavingsReminder(settings, reminderFor(base), 277_996, date)
  const local = reconcileRecordedTransfers(base, receipt, now)
  const remote = applySms(base, sms(), now).data
  const merged = mergeAppData({ base, local, remote,
    localUpdatedAt: '2026-10-23T12:01:00Z', remoteUpdatedAt: '2026-10-23T12:02:00Z' })
  assert.equal(merged.expenses.length, 1)
  assert.ok(merged.expenses[0].smsKey)
  assert.equal(remaining(merged), 722_004)
  assert.equal(merged.selfTax.accrued, 0)
})

test('repairs the legacy Sent plus saving SMS duplicate on reload without losing the SMS', () => {
  const data = cycle()
  delete data.revenue.selfTaxDue
  data.selfTax.accrued = 0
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
  assert.equal(totalOnDate(next.expenses, now), 0)
  assert.equal(remaining(next), 722_004)
  assert.equal(normalizeAppData(next).revenue.selfTaxDeducted, 277_996)
})

test('MONPAPOS records a loan payment without spending-limit use or self-tax', () => {
  const base = cycle()
  const result = applySms(base, sms(100_000, 'MONPAPOS', 900_000), now)
  assert.equal(result.expense!.kind, 'loan')
  assert.equal(result.data.expenses.length, 1)
  assert.equal(result.data.selfTax.accrued, base.selfTax.accrued)
  assert.equal(totalOnDate(result.data.expenses, now), 0)
  assert.equal(thisMonthTotal(result.data.expenses, now), 0)
  assert.equal(remaining(result.data), 900_000)
  assert.equal(result.data.missingAmounts, 0)
  assert.equal(normalizeAppData(result.data).expenses[0].kind, 'loan')
  assert.equal(applySms(result.data, sms(100_000, 'MONPAPOS', 900_000), now).duplicate, true)
  assert.equal(liveCycleLogAmounts(result.data).spent ?? 0, 0)
  assert.ok(diffActionLogs(base, result.data, { source: 'sms', at: now.toISOString() })
    .some((log) => log.title === 'Loan payment recorded' && !log.amounts?.spent))
  const mobile = buildMobileSnapshot({ spend: result.data, now })
  assert.equal(mobile.spend.todayTotal, 0)
  assert.equal(mobile.spend.expenses[0].kind, 'loan')
})

test('a merchant charge matching a transfer amount is still ordinary spending', () => {
  const base = cycle()
  const receipt = recordSavingsReminder(settings, reminderFor(base), 277_996, date)
  const confirmed = reconcileRecordedTransfers(base, receipt, now)
  const merchant = applySms(confirmed, sms(277_996, 'POS SHOP', 444_008), now)
  assert.equal(merchant.data.expenses.length, 2)
  assert.equal(totalOnDate(merchant.data.expenses, now), 277_996)
})
