import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData } from '../types'
import { normalizeAppData } from './appData'
import { applyNewBalance } from './archive'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { latestRevenue, survivalSnapshot } from './revenue'
import { applySms, isCreditMessage, isDebitMessage, parseCredit, parseDebit, smsKeyFromMessage } from './sms'

// Same template and amounts as the supplied receipts; account is synthetic.
const credit = 'TDB: Tanii 4000000000 dansand 56,000.00 MNT orlogo hiigdej bolomjit uldegdel 56,000.00 bolloo. 11.15.26'
const debit = 'TDB: Tanii 4000000000 dansnaas -5,000.00 MNT zarlaga hiigdej bolomjit uldegdel 50,950.00 bolloo. 11.15.26'
const now = new Date('2026-11-15T04:00:00Z')
const active = () => applyNewBalance(createDefaultAppData(), {
  amount: 56_000, endDate: '2026-11-23', saveThisMonth: false, now,
})
const paydayReceipt = (date: string, amount = '2,500,000.00', balance = '2,550,000.57') =>
  `TDB: Tanii 4000000000 dansand ${amount} MNT orlogo hiigdej bolomjit uldegdel ${balance} bolloo. ${date}`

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

test('Ordinary TDB income stays out of spending and keeps the current cycle', () => {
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

test('TDB cycle rollover uses the credited amount and inclusive bank-date window', () => {
  // The 26th receipt can still start its cycle when delivered on the 27th.
  const delivery = new Date(2026, 10, 27, 12)
  for (const day of [21, 22, 26, 27]) {
    for (const amount of ['2,499,999.99', '2,500,000.00', '2,600,000.00']) {
      const data = active()
      const expected = day >= 22 && day <= 26 && amount !== '2,499,999.99'
      const result = applySms(data, paydayReceipt(`11.${day}.26`, amount, '2,650,000.57'), delivery)
      assert.equal(Boolean(result.startedCycle), expected, `${day} / ${amount}`)
      assert.equal(result.transaction?.direction, 'income')
      assert.equal(result.data.archives.length, expected ? 1 : 0)
      if (expected) {
        assert.equal(latestRevenue(result.data.revenue)?.amount, 2_650_001)
        assert.equal(latestRevenue(result.data.revenue)?.receivedOn, `2026-11-${day}`)
        assert.equal(result.data.revenue.endDate, '2026-12-22')
      }
    }
  }
  const largeDebit = debit.replace('5,000.00', '2,500,000.00').replace('11.15.26', '11.22.26')
  assert.equal(applySms(active(), largeDebit, delivery).startedCycle, undefined)
})

test('TDB receipts open one cycle per monthly payday window', () => {
  const first = applySms(active(), paydayReceipt('11.22.26'), new Date(2026, 10, 22, 12))
  const second = applySms(normalizeAppData(first.data), paydayReceipt('11.26.26', '2,550,000.00', '5,100,000.57'),
    new Date(2026, 10, 26, 12))
  assert.equal(first.startedCycle, true)
  assert.equal(second.startedCycle, undefined)
  assert.equal(second.data.archives.length, 1)
  assert.equal(latestRevenue(second.data.revenue)?.id, latestRevenue(first.data.revenue)?.id)
  assert.equal(latestRevenue(second.data.revenue)?.amount, 5_100_001)
  assert.equal(second.data.settings.trackingEnabled, true)
  assert.equal(second.data.bankTransactions?.length, 2)

  const paused = { ...second.data, settings: { ...second.data.settings, trackingEnabled: false } }
  const nextMonth = applySms(paused, paydayReceipt('12.22.26'), new Date(2026, 11, 22, 12))
  assert.equal(nextMonth.startedCycle, true)
  assert.equal(nextMonth.data.settings.trackingEnabled, true)
  assert.equal(nextMonth.data.archives.length, 2)
  assert.equal(nextMonth.data.revenue.endDate, '2027-01-22')

  const manual = applyNewBalance(createDefaultAppData(), {
    amount: 56_000, endDate: '2026-12-22', saveThisMonth: false, now: new Date(2026, 10, 22, 12),
  })
  const afterManual = applySms(manual, paydayReceipt('11.26.26'), new Date(2026, 10, 26, 12))
  assert.equal(afterManual.startedCycle, undefined)
  assert.equal(latestRevenue(afterManual.data.revenue)?.id, latestRevenue(manual.revenue)?.id)
})

test('the payday starts a fresh cycle and is outside the previous spending window', () => {
  const at = (date: string) => new Date(`${date}T12:00:00`)
  const saved = applyNewBalance(createDefaultAppData(), {
    amount: 1_800_000, endDate: '2026-12-22', saveThisMonth: false, now: at('2026-11-22'),
  })
  const previous = normalizeAppData(saved)
  assert.equal(saved.budget.dailyLimit, 60_000)
  const today = buildMobileSnapshot({ spend: previous, now: at('2026-12-04') }).spend
  assert.equal(today.survival.daysLeft, 18)
  assert.equal(today.survival.dailySurvival, 100_000)
  assert.equal(today.survival.endDate, '2026-12-21')
  assert.equal(today.survival.nextPayday, '2026-12-22')
  assert.equal(today.foresee.at(-1)?.date, '2026-12-21')
  assert.equal(buildMobileSnapshot({ spend: previous, now: at('2026-12-21') }).spend.survival.daysLeft, 1)

  const payday = at('2026-12-22')
  const beforeSalary = buildMobileSnapshot({ spend: previous, now: payday }).spend
  assert.equal(beforeSalary.survival.status, 'awaiting_balance')
  assert.equal(beforeSalary.survival.daysLeft, 0)
  assert.equal(beforeSalary.survival.dailySurvival, 0)
  assert.equal(beforeSalary.dailyLimit, 0)
  assert.equal(beforeSalary.hasHardLimit, false)

  const paid = applySms(previous, paydayReceipt('12.22.26', '2,500,000.00', '4,299,900.00'), payday)
  assert.equal(paid.startedCycle, true)
  assert.equal(paid.data.archives.length, 1)
  assert.equal(paid.data.missingAmounts, 100)
  const afterSalary = buildMobileSnapshot({ spend: paid.data, now: payday }).spend
  assert.equal(afterSalary.survival.status, 'active')
  assert.equal(afterSalary.survival.cycleStart, '2026-12-22')
  assert.equal(afterSalary.survival.spentThisCycle, 0)
  assert.equal(afterSalary.todayTotal, 0)
  assert.equal(afterSalary.survival.daysLeft, 31)
  assert.equal(afterSalary.trackingEnabled, true)

  const firstDebit = debit.replace('11.15.26', '12.22.26').replace('50,950.00', '4,294,900.00')
  const spent = applySms(paid.data, firstDebit, new Date(2026, 11, 22, 13))
  assert.equal(spent.expense?.amount, 5_000)
  assert.equal(spent.data.expenses.length, 1)

  const delayed = applySms(previous, paydayReceipt('12.22.26'), at('2026-12-23'))
  assert.equal(delayed.data.revenue.spendFrom, '2026-12-22')
})

test('the spending window ends before a weekend-shifted payday and includes a custom end day', () => {
  const now = new Date(2026, 10, 15, 12)
  const shifted = active()
  assert.equal(survivalSnapshot(shifted.revenue, [], now).daysLeft, 8)
  const custom = { ...shifted.revenue, endDate: '2026-11-24' }
  assert.equal(survivalSnapshot(custom, [], now).daysLeft, 10)
  const legacy = { ...shifted.revenue, endDate: undefined }
  assert.equal(survivalSnapshot(legacy, [], now).daysLeft, 7)
})

test('An older qualifying TDB receipt stays in history when the budget has newer activity', () => {
  const date = new Date(2026, 10, 26, 12)
  const newer = applySms(active(), credit.replace('11.15.26', '11.26.26'), date)
  const late = applySms(newer.data, paydayReceipt('11.22.26'), date)
  assert.equal(late.startedCycle, undefined)
  assert.equal(late.data.revenue, newer.data.revenue)
  assert.equal(late.data.bankTransactions?.length, 2)

  const expired = applySms(active(), paydayReceipt('11.22.26'), new Date(2026, 11, 23, 12))
  assert.equal(expired.startedCycle, undefined)
  assert.equal(expired.data.bankTransactions?.length, 1)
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
