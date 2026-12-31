import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData, type AppData, type BankTransaction, type Expense } from '../types'
import { diffActionLogs } from './action-log'
import { normalizeAppData } from './appData'
import { applyNewBalance } from './archive'
import { applyBankRefund, bankRefundOptions, refundCandidates } from './bank-refund'
import { betWithdrawalCandidates, recordBetOutcome, requestBetWithdrawal, setBet } from './bets'
import { survivalWithBillHold } from './bill-hold'
import { setIncomeBetFlag } from './income-bet'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload, buildSpendView } from './mobile-snapshot'
import { setIncomeRecovered } from './recover-expense'
import { recordExpenseRefund, setExpenseRefunded } from './refund-expense'
import { applySms } from './sms'

const now = new Date('2026-10-12T08:00:00.000Z')
const at = now.toISOString()
const date = '2026-10-12'
const debit = '110*****02 has been debited with 1250.37. Date: 2026-10-12. Remarks: DEMO STORE Balance: 98749.63,'
const credit = '110*****02 has been credited with 1250.37. Date: 2026-10-12. Remarks: REVERSED DEMO Balance: 99950.00,'
const start = () => applyNewBalance(createDefaultAppData(), {
  amount: 100000, endDate: '2026-10-31', saveThisMonth: false, now: new Date('2026-10-10T03:00:00.000Z'),
})
function pair(late = false) {
  const pay = (data: AppData) => applySms(data, debit, now, null, '2026-10-12T07:00:00.000Z').data
  const receive = (data: AppData) => applySms(data, credit, now, null, '2026-10-12T07:01:00.000Z').data
  const data = late ? pay(receive(start())) : receive(pay(start()))
  const [incoming, outgoing] = data.bankTransactions!
  const change = { operationId: '1'.repeat(32), debitId: outgoing.id, creditId: incoming.id, linked: true }
  const undo = { ...change, operationId: '2'.repeat(32), linked: false, expectedLinkedAt: at }
  return { data, change, undo, incoming, outgoing }
}

for (const late of [false, true]) {
  test(late ? 'late debit stays visible and linkable with no expense' : 'a tracked purchase is offset without another cash credit', () => {
    const { data, change, undo, incoming, outgoing } = pair(late)
    const before = buildSpendView(data, now)
    assert.equal(before.transactions.length, 2)
    assert.equal(data.expenses.length, late ? 0 : 1)
    assert.equal(before.monthTotal, late ? 0 : 1250)
    assert.deepEqual(refundCandidates(data, incoming.id), [outgoing])
    assert.deepEqual(refundCandidates(data, outgoing.id), [incoming])
    const result = applyBankRefund(data, change, at)
    const saved = normalizeAppData(JSON.parse(JSON.stringify(result)))
    assert.deepEqual(saved.bankTransactions, data.bankTransactions)
    assert.deepEqual(saved.dailyBalances, data.dailyBalances)
    assert.equal(saved.missingAmounts, data.missingAmounts)
    assert.equal(saved.expenses.length, data.expenses.length)
    assert.equal(saved.expenses[0]?.refundedAt, late ? undefined : at)
    assert.equal(saved.expenses[0]?.refundAmount, undefined)
    assert.equal(bankRefundOptions(saved).get(incoming.id)?.partner?.id, outgoing.id)
    assert.equal(bankRefundOptions(saved).get(outgoing.id)?.partner?.id, incoming.id)
    assert.equal(refundCandidates(saved, incoming.id).length, 0)
    assert.equal(applySms(saved, credit, now).duplicate, true)
    assert.equal(applySms(saved, debit, now).duplicate, true)
    const snapshot = buildMobileSnapshot({ spend: saved, now })
    assert.equal(snapshot.spend.transactions.length, 2)
    assert.equal(snapshot.spend.monthTotal, 0)
    assert.equal(snapshot.spend.survival.remaining, 99950)
    assert.equal(snapshot.spend.survival.remaining, before.survival.remaining)
    assert.equal(snapshot.spend.balanceComparison.currentBalance, 99950)
    assert.equal(snapshot.spend.survival.usage?.spent, 0)
    assert.equal(snapshot.spend.survival.spendable, 99950)
    assert.ok(!('transactions' in buildRealtimePayload(snapshot).spend))
    const log = diffActionLogs(data, result, { source: 'ui', at })
    assert.deepEqual(log.map(row => row.type), ['expense_refunded'])
    assert.equal(log[0].amounts?.spent ?? 0, late ? 0 : -1250)
    assert.equal(log[0].meta?.creditId, incoming.id)
    assert.throws(() => applyBankRefund(saved, { ...undo, expectedLinkedAt: 'stale' }, at))
    const restored = applyBankRefund(saved, undo, at)
    assert.deepEqual(diffActionLogs(saved, restored, { source: 'ui', at }).map(row => row.type), ['expense_refund_undone'])
    assert.equal(buildSpendView(restored, now).monthTotal, before.monthTotal)
    assert.equal(buildSpendView(restored, now).survival.remaining, before.survival.remaining)
    assert.equal(restored.bankRefundLinks?.length, 0)
    assert.equal(data.expenses[0]?.refundedAt, undefined)
  })
}

test('match using receipt cents, direction and bank date, leaving ambiguous choices to the user', () => {
  const { data, change, incoming, outgoing } = pair()
  const choice = { ...incoming, id: 'other', note: 'Another credit' }
  const ambiguous = { ...data, bankTransactions: [choice, incoming, outgoing] }
  assert.deepEqual(refundCandidates(ambiguous, outgoing.id).map(row => row.id), [choice.id, incoming.id])
  const linked = applyBankRefund(ambiguous, change, at)
  assert.throws(() => applyBankRefund(linked, { ...change, creditId: choice.id }, at))
  for (const patch of [{ amount: 1250.38 }, { direction: 'expense' as const }, { date: '2026-10-11' }]) {
    const invalid = { ...data, bankTransactions: [{ ...incoming, ...patch }, outgoing] }
    assert.throws(() => applyBankRefund(invalid, change, at))
    assert.deepEqual(refundCandidates(invalid, outgoing.id), [])
  }
  const result = normalizeAppData({ ...linked, bankRefundLinks: [null, { ...linked.bankRefundLinks![0], creditId: 'missing' },
    ...linked.bankRefundLinks!, { id: outgoing.id, creditId: choice.id, linkedAt: at }] })
  assert.deepEqual(result.bankRefundLinks, linked.bankRefundLinks)
})

test('a linked credit and debit cannot be used for another offset or manual receipt', () => {
  const { data, incoming, outgoing, change } = pair()
  const id = data.expenses[0].id
  const linked = applyBankRefund(data, change, at)
  assert.equal(setIncomeRecovered(linked, incoming.id, true, now), linked)
  assert.throws(() => setIncomeBetFlag(linked, incoming.id, true, now))
  assert.throws(() => recordExpenseRefund(linked, id, outgoing.amount, now))
  assert.throws(() => setExpenseRefunded(linked, id, false, now))
  const other: Expense = { id: 'game', amount: 10, note: 'Game', category: 'other', date, createdAt: at }
  const game = setBet({ ...linked, expenses: [other, ...linked.expenses] }, other.id, 2, 'pending', now)
  const won = recordBetOutcome(game, other.id, other.id, 'won', 20, now)
  const waiting = requestBetWithdrawal(won, other.id, other.id, now)
  assert.equal(betWithdrawalCandidates(waiting, waiting.expenses[0]).length, 0)
  for (const blocked of [
    setIncomeRecovered(data, incoming.id, true, now), setIncomeBetFlag(data, incoming.id, true, now),
    recordExpenseRefund(data, id, 500, now), setBet(data, id, 2, 'pending', now),
    ...([{ kind: 'loan' }, { kind: 'savings' }, { kind: 'reserved' }, { billId: 'bill' }] as Partial<Expense>[])
      .map(patch => ({ ...data, expenses: [{ ...data.expenses[0], ...patch }] })),
  ]) assert.throws(() => applyBankRefund(blocked, change, at))
})

test('an archived charge can be linked without resetting the new cycle or changing its balance', () => {
  const { data, outgoing, incoming, change, undo } = pair()
  const next = applyNewBalance({ ...data, bankTransactions: [outgoing], dailyBalances: [] }, {
    amount: 100000, endDate: '2026-11-21', saveThisMonth: false, now: new Date('2026-10-13T02:00:00.000Z'),
  })
  const later = new Date('2026-10-14T02:00:00.000Z')
  const receipt: BankTransaction = { ...incoming, date: '2026-10-14', occurredAt: later.toISOString(), balance: 101250.37 }
  const withReturn = { ...next, bankTransactions: [receipt, outgoing] }
  assert.equal(survivalWithBillHold(withReturn, later).budgetReset?.id, receipt.id)
  const linked = applyBankRefund(withReturn, change, later.toISOString())
  const view = survivalWithBillHold(linked, later)
  assert.equal(view.budgetReset, undefined)
  assert.equal(view.remaining, 101250.37)
  assert.equal(linked.archives[0].expenses[0].refundedAt, later.toISOString())
  assert.equal(linked.expenses.length, 0)
  assert.equal(applyBankRefund(linked, { ...undo, expectedLinkedAt: later.toISOString() }, at).archives[0].expenses[0].refundedAt, undefined)
})

test('server links and undo survive concurrent local edits, recovery marks and rollover', () => {
  const { data, change, undo, incoming } = pair()
  const linked = applyBankRefund(data, change, at)
  function merge(base: AppData, local: AppData, remote: AppData) {
    return mergeAppData({ base, local, remote, localUpdatedAt: '2026-10-13T02:00:00.000Z', remoteUpdatedAt: at })
  }
  const edit = (source: AppData) => ({ ...source, expenses: [{ ...source.expenses[0], category: 'food' }] })
  const merged = merge(data, setIncomeRecovered(edit(data), incoming.id, true, now), linked)
  const transfer = { ...data, expenses: [{ ...data.expenses[0], category: 'savings' }] }
  assert.deepEqual(merge(data, transfer, linked).bankRefundLinks, linked.bankRefundLinks)
  assert.equal(merged.expenses.length, 1)
  assert.equal(merged.expenses[0].category, 'food')
  assert.equal(merged.expenses[0].refundedAt, at)
  assert.deepEqual(merged.bankRefundLinks, linked.bankRefundLinks)
  const reopened = merge(linked, edit(linked), applyBankRefund(linked, undo, at))
  assert.equal(reopened.expenses[0].category, 'food')
  assert.equal(reopened.expenses[0].refundedAt, undefined)
  assert.deepEqual(reopened.bankRefundLinks, [])
  const rollover = applyNewBalance(data, { amount: 90000, endDate: '2026-11-21', saveThisMonth: false, now })
  const closed = merge(data, rollover, linked)
  assert.equal(closed.expenses.length, 0)
  assert.equal(closed.archives[0].expenses[0].refundedAt, at)
  assert.deepEqual(closed.bankRefundLinks, linked.bankRefundLinks)
})
