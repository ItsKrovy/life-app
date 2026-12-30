import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recordPayment } from '@/modules/subscriptions/lib/calc'
import { createDefaultSubscriptionsData, type Bill } from '@/modules/subscriptions/lib/types'
import { canEditExpenseSource, createDefaultAppData, type AppData, type Expense } from '../types'
import { normalizeAppData } from './appData'
import { addExpense, withExpenseSource } from './apply-expense'
import { linkExpenseToBill } from './link-expense-bill'
import { mergeAppData } from './merge'
import { buildSpendView } from './mobile-snapshot'
import { recordExpenseRefund, setExpenseRefunded } from './refund-expense'
import { releaseEssentialCharge } from './reserved-expense'
import { applySms } from './sms'

const date = '2026-11-07'
const now = new Date('2026-11-07T04:00:00Z')
const cycle = (): AppData => ({ ...createDefaultAppData(), revenue: {
  payday: 22, setupMode: 'balance', spendFrom: '2026-11-01', endDate: '2026-11-30',
  entries: [{ id: 'cycle', amount: 300000, receivedOn: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' }],
} })
const power: Bill = { id: 'power', name: 'Power', amount: 12000, category: 'Utilities', frequency: 'monthly',
  nextDue: date, anchorDay: 7, paused: false, autopay: false, essential: true, notes: '' }
const internet = { ...power, id: 'internet', name: 'Internet', amount: 23000, essential: false }
const purchase = { id: 'manual', amount: power.amount, date, note: power.name, category: 'bills', createdAt: now.toISOString() } satisfies Expense

test('correct two linked payments without changing either bill or the bank record', () => {
  for (const bank of [false, true]) {
    const start = cycle()
    if (bank) {
      const at = '2026-11-07T02:00:00.000Z'
      start.bankTransactions = [{ id: 'receipt', amount: 1000, balance: 299000.51, direction: 'expense',
        date, note: 'Bank', occurredAt: at, recordedAt: at, sequence: 0 }]
    }
    const cash = bank ? 299000.51 : 300000
    let data = start
    let bills = { ...createDefaultSubscriptionsData(), bills: [power, internet] }
    for (const bill of bills.bills) {
      const added = addExpense(data, { ...purchase, id: bill.id, amount: bill.amount, note: bill.name }, now)
      data = linkExpenseToBill(added.data, added.expense, bill)
      bills = recordPayment(bills, bill.id, bill.amount, date, date)
    }
    assert.equal(buildSpendView(data, now, bills).survival.remaining, cash - 35000)
    const corrected = normalizeAppData({ ...data, expenses: data.expenses.map(e => withExpenseSource(e, true)) })
    const view = buildSpendView(corrected, now, bills)
    assert.equal(view.survival.remaining, cash)
    assert.equal(view.survival.usage?.used, 0)
    assert.equal(view.todayTotal, 0)
    assert.equal(view.monthTotal, 35000)
    assert.equal(view.dailyLimit, buildSpendView(start, now).dailyLimit)
    assert.equal(view.recoveryDays, 0)
    assert.equal(view.balanceComparison.currentBalance, cash)
    assert.deepEqual(corrected.bankTransactions ?? [], start.bankTransactions ?? [])
    assert.equal(bills.payments.length, 2)
    for (const payment of bills.payments) {
      const row = view.transactions.find(e => e.billOccurrenceId === payment.occurrenceId)
      assert.equal(row?.differentSource, true)
      assert.equal(row?.amount, payment.amount)
    }
    const [first, second] = corrected.expenses
    const reversed = { ...corrected, expenses: [withExpenseSource(first, false), second] }
    assert.equal(buildSpendView(reversed, now, bills).survival.remaining, cash - first.amount)
    assert.equal(releaseEssentialCharge(corrected, first.billOccurrenceId!).expenses[0].differentSource, true)
  }
})

test('a later debit of the same amount cannot absorb an externally paid bill', () => {
  const linked = linkExpenseToBill({ ...cycle(), expenses: [purchase] }, { ...purchase, differentSource: true }, power)
  const result = applySms(linked,
    '110*****02 has been debited with 12000.00. Date: 2026-11-07. Remarks: Power Balance: 288000.00,', now)
  assert.equal(result.data.expenses.length, 2)
  assert.ok(result.expense?.smsKey)
  assert.equal(canEditExpenseSource(result.expense!), false)
  assert.equal(result.data.expenses.find(e => e.id === purchase.id)?.smsKey, undefined)
  assert.equal(buildSpendView(result.data, now).survival.remaining, 288000)
  assert.equal(result.data.missingAmounts ?? 0, 0)
  assert.throws(() => withExpenseSource(result.expense!, true))
  const invalid = normalizeAppData({ ...cycle(), expenses: [{ ...purchase, differentSource: true, smsKey: 'bank' }] })
  assert.equal(buildSpendView(invalid, now).survival.remaining, 288000)
})

test('an external refund and its reversal never credit or debit the tracked account', () => {
  const added = addExpense(cycle(), { ...purchase, differentSource: true }, now)
  const refunded = recordExpenseRefund(added.data, purchase.id, 11000, now)
  for (const data of [added.data, refunded, setExpenseRefunded(refunded, purchase.id, false, now)]) {
    assert.equal(buildSpendView(data, now).survival.remaining, 300000)
    assert.deepEqual(data.budget, added.data.budget)
  }
})

test('a source change and a concurrent bill link survive a three-way merge in either order', () => {
  const base = { ...cycle(), expenses: [purchase] }
  const linked = linkExpenseToBill(base, purchase, power)
  const external = { ...base, expenses: [withExpenseSource(purchase, true)] }
  for (const [local, remote] of [[linked, external], [external, linked]]) {
    const merged = mergeAppData({ base, local, remote, localUpdatedAt: now.toISOString(), remoteUpdatedAt: purchase.createdAt })
    assert.equal(merged.expenses.length, 1)
    assert.equal(merged.expenses[0].differentSource, true)
    assert.equal(merged.expenses[0].billOccurrenceId, linked.expenses[0].billOccurrenceId)
    assert.equal(buildSpendView(merged, now).survival.remaining, 300000)
  }
})
