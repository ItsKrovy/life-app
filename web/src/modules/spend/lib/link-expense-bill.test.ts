import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDefaultAppData, type Expense } from '../types'
import { createDefaultSubscriptionsData, type Bill } from '@/modules/subscriptions/lib/types'
import { linkExpenseToBill, suggestedExpenseBills } from './link-expense-bill'
import { releaseEssentialCharge } from './reserved-expense'

const bill: Bill = { id: 'power', name: 'Electricity', amount: 10000, category: 'Utilities', frequency: 'monthly', nextDue: '2026-10-01', anchorDay: 1, paused: false, autopay: true, essential: true, notes: '' }
const expense: Expense = { id: 'chosen', amount: 10000, category: 'other', note: 'Multi-service app', date: '2026-10-01', createdAt: '2026-10-01T00:00:00Z' }

test('suggestions include tolerance boundary, exclude paused bills, and rank nearby dates', () => {
  const bills = { ...createDefaultSubscriptionsData(), bills: [
    { ...bill, id: 'far', nextDue: '2026-12-01' }, bill,
    { ...bill, id: 'boundary', amount: 11000 }, { ...bill, id: 'outside', amount: 11001 },
    { ...bill, id: 'paused', paused: true },
  ] }
  assert.deepEqual(suggestedExpenseBills(bills, 10000, '2026-10-01').map(b => b.id), ['power', 'boundary', 'far'])
})

test('essential linking changes only the selected expense and undo preserves manually entered rows', () => {
  const data = { ...createDefaultAppData(), expenses: [expense, { ...expense, id: 'other' }] }
  const linked = linkExpenseToBill(data, expense, bill)
  assert.equal(linked.expenses.length, 2)
  assert.equal(linked.expenses[0].kind, 'reserved')
  assert.equal(linked.expenses[1].kind, undefined)
  const undone = releaseEssentialCharge(linked, linked.expenses[0].billOccurrenceId!)
  assert.equal(undone.expenses.length, 2)
  assert.equal(undone.expenses[0].kind, 'spend')
  assert.equal(undone.expenses[0].billOccurrenceId, undefined)
  assert.throws(() => linkExpenseToBill(linked, expense, bill))
})

test('non-essential linked payments remain spending and retain original expense on undo', () => {
  const linked = linkExpenseToBill({ ...createDefaultAppData(), expenses: [expense] }, expense, { ...bill, essential: false })
  assert.equal(linked.expenses[0].kind, 'spend')
  assert.equal(releaseEssentialCharge(linked, linked.expenses[0].billOccurrenceId!).expenses.length, 1)
})
