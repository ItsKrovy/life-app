import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData } from '../types'
import { normalizeAppData } from './appData'
import { applyNewBalance } from './archive'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { survivalSnapshot } from './revenue'
import { applySms, isCreditMessage, isDebitMessage, parseCredit, parseDebit, smsKeyFromMessage } from './sms'

// Same template and amounts as the supplied receipts; account is synthetic.
const credit = 'TDB: Tanii 4000000000 dansand 56,000.00 MNT orlogo hiigdej bolomjit uldegdel 56,000.00 bolloo. 11.15.26'
const debit = 'TDB: Tanii 4000000000 dansnaas -5,000.00 MNT zarlaga hiigdej bolomjit uldegdel 50,950.00 bolloo. 11.15.26'
const now = new Date('2026-11-15T04:00:00Z')
const active = () => applyNewBalance(createDefaultAppData(), {
  amount: 56_000, endDate: '2026-11-23', saveThisMonth: false, now,
})

test('TDB receipts parse direction, positive movement amounts, reported balance and MM.DD.YY dates', () => {
  assert.deepEqual(parseCredit(credit), { amount: 56_000, balance: 56_000, date: '2026-11-15', remarks: '' })
  assert.deepEqual(parseDebit(debit), { amount: 5_000, balance: 50_950, date: '2026-11-15', remarks: '' })
  assert.equal(isCreditMessage(credit), true)
  assert.equal(isDebitMessage(debit), true)
  assert.equal(isDebitMessage(credit), false)
  assert.equal(isCreditMessage(debit), false)
  assert.equal(parseDebit(credit), null)
  assert.equal(parseCredit(debit), null)
  assert.equal(parseCredit(credit.replace('11.15.26', '01.02.27'))?.date, '2027-01-02')
  assert.equal(parseDebit(`\n${debit.replace(' MNT ', '\nMNT ')} `)?.balance, 50_950)
  assert.equal(parseDebit(debit.toLowerCase())?.amount, 5_000)
  assert.equal(parseDebit(debit.replace('50,950.00', '50,950.57'))?.balance, 50_950.57)
})

test('TDB rejects malformed receipts without changing storage data', () => {
  const data = active()
  for (const message of [
    debit.replace('11.15.26', '15.11.26'), debit.replace('11.15.26', '02.30.26'),
    debit.replace('11.15.26', '02.29.25'), debit.replace('5,000.00', '0.00'),
    debit.replace('-5,000.00', '5,000.00'), debit.replace('zarlaga', 'orlogo'),
    debit.replace('5,000.00', '5,00.00'), debit.replace('MNT', 'USD'),
    debit.replace('50,950.00', '-50,950.00'), credit.replace('56,000.00 MNT', '-56,000.00 MNT'),
    'TDB: Your OTP is 123456',
  ]) {
    assert.equal(parseDebit(message), null, message)
    assert.equal(parseCredit(message), null, message)
    assert.equal(applySms(data, message, now).data, data, message)
  }
  assert.equal(parseCredit(credit.replace('11.15.26', '02.29.28'))?.date, '2028-02-29')
})

test('TDB income never becomes spending or automatically starts a salary cycle', () => {
  const data = active()
  const result = applySms(data, credit, now)
  assert.equal(result.transaction?.direction, 'income')
  assert.equal(result.transaction?.amount, 56_000)
  assert.equal(result.startedCycle, undefined)
  assert.equal(result.data.archives.length, 0)
  assert.equal(result.data.expenses.length, 0)
  assert.deepEqual(result.data.selfTax, data.selfTax)
  assert.equal(result.data.dailyBalances?.[0]?.balance, 56_000)
})

test('TDB debit stays unclassified and does not consume a reserved bill with the same amount', () => {
  const data = active()
  data.expenses = [{ id: 'reserved', amount: 5_000, category: 'bills', kind: 'reserved',
    note: 'Phone', date: '2026-11-15', createdAt: now.toISOString(), billId: 'phone' }]
  const result = applySms(data, debit, now)
  assert.equal(result.expense?.category, 'other')
  assert.equal(result.expense?.amount, 5_000)
  assert.equal(result.expense?.note, '')
  assert.equal(result.expense?.billId, undefined)
  assert.equal(result.billPayment, undefined)
  assert.equal(result.data.expenses.length, 2)
  assert.equal(result.data.expenses.find(row => row.id === 'reserved')?.smsKey, undefined)
  assert.equal(result.transaction?.direction, 'expense')
  assert.equal(result.transaction?.balance, 50_950)
  const ordinary = applySms(active(), debit, now)
  assert.equal(survivalSnapshot(ordinary.data.revenue, ordinary.data.expenses, now).remaining, 50_950)
  assert.equal(ordinary.data.missingAmounts, 50)
})

test('TDB receive timestamp distinguishes identical receipts and deduplicates retry deliveries', () => {
  const firstTime = '2026-11-15T04:00:00Z'
  const secondTime = '2026-11-15T05:00:00Z'
  assert.equal(smsKeyFromMessage(debit, firstTime), smsKeyFromMessage(debit, String(Date.parse(firstTime))))
  assert.notEqual(smsKeyFromMessage(debit, firstTime), smsKeyFromMessage(debit, secondTime))
  assert.equal(smsKeyFromMessage(debit, 'invalid'), smsKeyFromMessage(debit))
  const golomt = '110*****02 has been credited with 10.00'
  assert.equal(smsKeyFromMessage(golomt, firstTime), smsKeyFromMessage(golomt))
  const first = applySms(active(), debit, now, undefined, firstTime)
  const retry = applySms(first.data, debit, now, undefined, String(Date.parse(firstTime)))
  assert.equal(retry.duplicate, true)
  assert.equal(retry.data, first.data)
  const second = applySms(first.data, debit, now, undefined, secondTime)
  assert.equal(second.duplicate, false)
  assert.equal(second.data.bankTransactions?.length, 2)
  assert.equal(second.data.expenses.length, 2)
  assert.equal(second.expense?.smsKey, second.transaction?.id)
  const noTime = applySms(active(), debit, now)
  assert.equal(applySms(noTime.data, debit, now).duplicate, true)
})

test('TDB late receipts fill history without replacing the current budget', () => {
  const first = applySms(active(), debit, now, undefined, '2026-11-15T04:00:00Z')
  const delayed = applySms(first.data, credit.replace('11.15.26', '11.14.26'), now,
    undefined, '2026-11-14T04:00:00Z')
  assert.equal(delayed.expense, null)
  assert.deepEqual(delayed.data.revenue, first.data.revenue)
  assert.equal(delayed.data.bankTransactions?.length, 2)
  assert.equal(delayed.data.dailyBalances?.[0]?.balance, 50_950)
})

test('balance refresh can record a new TDB receipt after an intervening change', () => {
  const first = applySms(active(), debit, now, undefined, '2026-11-15T04:00:00Z')
  const deposit = credit.replace('56,000.00 MNT', '5,000.00 MNT').replace('uldegdel 56,000.00', 'uldegdel 55,950.00')
  const next = applySms(first.data, deposit, now, undefined, '2026-11-15T04:00:01Z')
  const refreshed = applySms(next.data, debit, now, undefined, '2026-11-15T04:00:02Z', now, 'balance-refresh')
  assert.equal(refreshed.duplicate, false)
  assert.equal(refreshed.data.expenses.length, 2)
  assert.equal(refreshed.data.dailyBalances?.[0]?.balance, 50_950)
})

test('TDB relay and inbox refresh deduplicate timestamp drift in either order', () => {
  const relayTime = '2026-11-15T04:00:00.000Z'
  const inboxTime = '2026-11-15T04:00:01.476Z'
  const relay = [relayTime, 'relay'] as const
  const refresh = [inboxTime, 'balance-refresh'] as const
  for (const [[firstTime, firstSource], [secondTime, secondSource]] of [[relay, refresh], [refresh, relay]]) {
    const first = applySms(active(), debit, now, undefined, firstTime, now, firstSource)
    const stored = normalizeAppData(first.data)
    const second = applySms(stored, debit, now, undefined, secondTime, now, secondSource)
    assert.equal(second.duplicate, true)
    assert.equal(second.data, stored)
    assert.equal(second.expense?.id, first.expense?.id)
  }
  const first = applySms(active(), debit, now, undefined, relayTime)
  assert.equal(applySms(first.data, debit, now, undefined, inboxTime).duplicate, false)
  const differentAccount = applySms(first.data, debit.replace('4000000000', '4000000001'), now, undefined, inboxTime, now, 'balance-refresh')
  assert.equal(differentAccount.duplicate, false)
})

test('TDB receipts remain in paused/between-cycle history and snapshots for other devices', () => {
  const closed = active()
  closed.revenue.endDate = '2026-11-14'
  for (const data of [closed, { ...active(), settings: { currency: 'MNT', trackingEnabled: false } }]) {
    const incoming = applySms(data, credit, now)
    const outgoing = applySms(incoming.data, debit, now)
    assert.equal(outgoing.data.expenses.length, 0)
    assert.equal(outgoing.data.bankTransactions?.length, 2)
    const snapshot = buildMobileSnapshot({ spend: outgoing.data, now })
    assert.equal(snapshot.spend.transactions.length, 2)
    assert.equal('transactions' in buildRealtimePayload(snapshot).spend, false)
  }
})
