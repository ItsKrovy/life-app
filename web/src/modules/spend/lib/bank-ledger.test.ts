import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData, type AppData } from '../types'
import { normalizeAppData } from './appData'
import { applyNewBalance, createCycleArchive } from './archive'
import { bankBalanceOn, recordDailyBankBalance, transactionRows } from './bank-ledger'
import { buildBalanceComparison } from './balance-comparison'
import { diffActionLogs } from './action-log'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { resetSpendWindow } from './reset-window'
import { applySms, parseCredit } from './sms'

const morning = new Date('2026-10-27T00:10:00Z')
const at = (date: string, hour = '12') => new Date(`${date}T${hour}:00:00Z`)
function message(direction: 'credited' | 'debited', date: string, amount: number, balance: number, note = 'TRANSFER') {
  return `110*****02 has been ${direction} with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${note} Balance: ${balance.toFixed(2)},`
}
function active(): AppData {
  return applyNewBalance(createDefaultAppData(), { amount: 100_000, endDate: '2026-11-21',
    saveThisMonth: false, now: at('2026-10-22') })
}
function receive(data: AppData, direction: 'credited' | 'debited', date: string, amount: number, balance: number, note?: string) {
  return applySms(data, message(direction, date, amount, balance, note), at(date))
}

test('income retains the actual amount and cents without becoming spending or self-tax', () => {
  const before = active()
  const result = receive(before, 'credited', '2026-10-26', 20_000.50, 120_000.57)
  assert.equal(result.data.bankTransactions?.length, 1)
  assert.equal(result.transaction?.amount, 20_000.50)
  assert.equal(result.transaction?.direction, 'income')
  assert.equal(result.data.expenses.length, 0)
  assert.deepEqual(result.data.selfTax, before.selfTax)
  assert.equal(bankBalanceOn(result.data, '2026-10-26')?.balance, 120_000.57)
  const logs = diffActionLogs(before, result.data, { source: 'sms' })
  assert.equal(logs.filter(log => log.type === 'income_added').length, 1)
})

test('salary receipts log incoming money separately from the post-salary balance and survive the next cycle', () => {
  const data = receive(active(), 'debited', '2026-10-26', 2_000, 98_000).data
  const salary = receive(data, 'credited', '2026-11-22', 2_500_000.25, 2_598_000.57)
  assert.equal(salary.startedCycle, true)
  assert.equal(salary.transaction?.amount, 2_500_000.25)
  assert.equal(salary.data.bankTransactions?.length, 2)
  assert.equal(salary.data.archives.length, 1)
  const reset = applyNewBalance(salary.data, { amount: 500_000, endDate: '2026-12-22', saveThisMonth: false, now: at('2026-12-01') })
  assert.deepEqual(reset.bankTransactions, salary.data.bankTransactions)
  assert.deepEqual(reset.dailyBalances, salary.data.dailyBalances)
})

test('paused and between-cycle SMS still record both directions, without adding spend', () => {
  const closed = active()
  closed.revenue.endDate = '2026-10-23'
  for (const data of [{ ...active(), settings: { currency: 'MNT', trackingEnabled: false } }, closed]) {
    const debit = receive(data, 'debited', '2026-10-26', 2_000, 98_000)
    const credit = receive(debit.data, 'credited', '2026-10-27', 5_000, 103_000)
    assert.equal(credit.data.expenses.length, 0)
    assert.equal(credit.data.bankTransactions?.length, 2)
    assert.equal(credit.data.dailyBalances?.[0]?.balance, 103_000)
  }
})

test('duplicate receipts stay deduplicated after cycles and after the short seen-key cache expires', () => {
  const raw = message('credited', '2026-10-26', 5_000, 105_000)
  const first = applySms(active(), raw, at('2026-10-26'))
  const data = { ...first.data, expenses: [], archives: [], seenSmsKeys: [] }
  const duplicate = applySms(data, raw, at('2026-11-26'))
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.data, data)
  assert.equal(duplicate.data.bankTransactions?.length, 1)
})

test('morning records yesterday, carries quiet days, excludes this morning and is idempotent', () => {
  let data = receive(active(), 'debited', '2026-10-25', 2_000, 98_000.57).data
  data = receive(data, 'credited', '2026-10-27', 10_000, 108_000.57).data
  const saved = recordDailyBankBalance(data, '2026-10-26', morning)
  const yesterday = saved.dailyBalances!.find(row => row.id === '2026-10-26')!
  assert.equal(yesterday.balance, 98_000.57)
  assert.equal(yesterday.observedOn, '2026-10-25')
  assert.equal(recordDailyBankBalance(saved, '2026-10-26', new Date(morning.getTime() + 60_000)), saved)
  const empty = createDefaultAppData()
  assert.equal(recordDailyBankBalance(empty, '2026-10-26', morning), empty)
})

test('late deliveries repair historical carried days without moving today’s budget or latest balance backward', () => {
  let data = receive(active(), 'debited', '2026-10-24', 2_000, 98_000).data
  data = recordDailyBankBalance(data, '2026-10-26', morning)
  data = receive(data, 'credited', '2026-10-27', 10_000, 103_000).data
  const result = applySms(data, message('debited', '2026-10-25', 5_000, 93_000), at('2026-10-27'), undefined, '2026-10-25T14:00:00Z')
  assert.deepEqual(result.data.revenue, data.revenue)
  assert.deepEqual(result.data.budget, data.budget)
  assert.equal(bankBalanceOn(result.data, '2026-10-26')?.balance, 93_000)
  assert.equal(bankBalanceOn(result.data, '2026-10-27')?.balance, 103_000)
})

test('phone timestamps order same-day delayed receipts, with receipt order resolving identical timestamps', () => {
  const raw = message('credited', '2026-10-26', 10_000, 110_000)
  const first = applySms(active(), raw, at('2026-10-26'), undefined, '2026-10-26T12:00:00Z')
  const late = applySms(first.data, message('debited', '2026-10-26', 2_000, 100_000), at('2026-10-26', '14'), undefined, '2026-10-26T10:00:00Z')
  assert.deepEqual(late.data.revenue, first.data.revenue)
  assert.equal(bankBalanceOn(late.data, '2026-10-26')?.balance, 110_000)
  const next = applySms(late.data, message('debited', '2026-10-26', 3_000, 107_000), at('2026-10-26'), undefined, '2026-10-26T12:00:00Z')
  assert.equal(bankBalanceOn(next.data, '2026-10-26')?.balance, 107_000)
})

test('recorded lookback survives balance edits and resets, preserves cents, and never reads archived expenses', () => {
  const past = receive(active(), 'credited', '2026-10-26', 20_000, 120_000.57).data
  const reset = resetSpendWindow(past, { paydayKeep: 5_000, now: at('2026-10-27') })
  let data = applyNewBalance(reset, { amount: 250_000, endDate: '2026-12-21', saveThisMonth: false, now: at('2026-11-22') })
  data = receive(data, 'debited', '2026-11-26', 2_000, 248_000.32).data
  for (const archive of data.archives) Object.defineProperty(archive, 'expenses', { get() { throw new Error('Lookback replayed archived expenses') } })
  const result = buildBalanceComparison(data, at('2026-11-26'))
  assert.equal(result.basis, 'bank')
  assert.equal(result.currentBalance, 248_000.32)
  assert.equal(result.sameDateLastMonth.balance, 120_000.57)
  assert.equal(result.sameDateLastMonth.gap, -127_999.75)
  assert.equal(result.sameDateLastMonth.source, 'bank')
  data.revenue.entries[0]!.amount = 999_999
  const changed = buildBalanceComparison(data, at('2026-11-26'))
  assert.equal(changed.currentBalance, result.currentBalance)
  assert.deepEqual(changed.sameDateLastMonth, result.sameDateLastMonth)
})

test('recorded history never invents dates before collection began, even if an old cycle covers them', () => {
  let data = receive(active(), 'credited', '2026-10-26', 10_000, 110_000).data
  data = receive(data, 'debited', '2026-11-01', 2_000, 108_000).data
  const result = buildBalanceComparison(data, at('2026-11-01'))
  assert.equal(result.sameDateLastMonth.status, 'no_history')
  assert.equal(result.sameDateLastMonth.balance, null)
  assert.equal(buildBalanceComparison(data, at('2026-11-26')).sameDateLastMonth.balance, 110_000)
})

test('bank comparison works outside an active spending cycle and retains cycle-day alignment', () => {
  let data = receive(active(), 'credited', '2026-10-26', 10_000, 110_000).data
  const past = createCycleArchive(data, at('2026-11-22'))
  data = { ...data, archives: [past], revenue: { ...data.revenue, spendFrom: '2026-11-22', endDate: '2026-12-21' } }
  data = receive(data, 'debited', '2026-11-26', 2_000, 108_000).data
  assert.equal(buildBalanceComparison(data, at('2026-11-26')).previousCycleDay.date, '2026-10-26')
  assert.equal(buildBalanceComparison(data, at('2026-12-26')).currentBalance, 108_000)
})

test('cloud merge and normalization retain bank history when an older client saves another setting', () => {
  const base = active()
  const remote = receive(base, 'credited', '2026-10-26', 10_000, 110_000).data
  const local = { ...base, settings: { ...base.settings, smsSender: 'GOLOMT' }, updatedAt: '2026-10-27T12:00:00Z' }
  const merged = mergeAppData({ base, local, remote, localUpdatedAt: local.updatedAt, remoteUpdatedAt: remote.updatedAt })
  assert.equal(merged.bankTransactions?.length, 1)
  assert.equal(merged.dailyBalances?.length, 1)
  assert.equal(merged.settings.smsSender, 'GOLOMT')
  const normalized = normalizeAppData(JSON.parse(JSON.stringify(merged)))
  assert.deepEqual(normalized.bankTransactions, merged.bankTransactions)
  assert.deepEqual(normalized.dailyBalances, merged.dailyBalances)
  assert.equal(normalizeAppData({ bankTransactions: [null, { amount: NaN }], dailyBalances: [null] }).bankTransactions?.length, 0)
  const corrected = mergeAppData({ base: remote, local: { ...remote, settings: local.settings },
    remote: { ...remote, bankTransactions: [], dailyBalances: [] },
    localUpdatedAt: local.updatedAt, remoteUpdatedAt: remote.updatedAt })
  assert.deepEqual(corrected.bankTransactions, [])
  assert.deepEqual(corrected.dailyBalances, [])
  assert.equal(corrected.settings.smsSender, 'GOLOMT')
})

test('transaction lists join debit receipts once, retain receipts after spend deletion, and include income in full snapshots only', () => {
  const debit = receive(active(), 'debited', '2026-10-26', 2_000, 98_000)
  const data = receive(debit.data, 'credited', '2026-10-27', 10_000, 108_000).data
  const rows = transactionRows(data.expenses, data.bankTransactions!)
  assert.equal(rows.length, 2)
  assert.equal(rows.find(row => row.bank?.direction === 'expense')?.id, debit.expense?.id)
  assert.equal(rows.find(row => row.bank?.direction === 'income')?.bankOnly, true)
  assert.equal(transactionRows([], data.bankTransactions!).length, 2)
  const snapshot = buildMobileSnapshot({ spend: data, now: at('2026-10-27') })
  assert.equal(snapshot.spend.transactions.length, 2)
  const compact = buildRealtimePayload(snapshot)
  assert.equal('transactions' in compact.spend, false)
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 10_000)
})

test('web and full snapshots order linked bank transactions by the receipt time', () => {
  const date = '2026-10-26'
  const debitTime = `${date}T10:00:00.000Z`
  const creditTime = `${date}T10:19:38.000Z`
  const debit = applySms(active(), message('debited', date, 2_000, 98_000), at(date), undefined, debitTime)
  const credit = applySms(debit.data, message('credited', date, 10_000, 108_000), at(date), undefined, creditTime)
  const rows = transactionRows(credit.data.expenses, credit.data.bankTransactions!)
  assert.deepEqual(rows.map(row => row.createdAt), [creditTime, debitTime])
  assert.equal(rows[1]?.id, debit.expense?.id)
  assert.equal(credit.data.expenses[0]?.createdAt, at(date).toISOString())
  assert.deepEqual(buildMobileSnapshot({ spend: credit.data, now: at(date) }).spend.transactions, rows)
})

test('SMS parsing rejects impossible dates and supports multiline bank messages', () => {
  assert.equal(parseCredit(message('credited', '2026-02-30', 2_000, 100_000)), null)
  const data = receive(active(), 'credited', '2026-10-26', 2_000, 102_000).data
  const multiline = message('credited', '2026-10-27', 3_000, 105_000).replace(' Remarks:', '\nRemarks:')
  assert.equal(applySms(data, multiline, at('2026-10-27')).transaction?.amount, 3_000)
})
