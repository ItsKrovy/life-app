import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createDefaultAppData, type AppData, type Expense } from '../types'
import { markExpenseAsSavings } from './reclassify-expense'
import { survivalSnapshot } from './revenue'

function fixture(expense: Expense): AppData {
  return {
    ...createDefaultAppData(),
    expenses: [expense],
    selfTax: { accrued: 32_200, rate: 10 },
    revenue: {
      payday: 22,
      entries: [
        {
          id: 'revenue-1',
          amount: 1_000_000,
          receivedOn: '2026-09-01',
          createdAt: '2026-09-01T00:00:00.000Z',
        },
      ],
      spendFrom: '2026-09-01',
      endDate: '2026-09-30',
      setupMode: 'balance',
    },
    budget: { dailyLimit: 25_000, updatedAt: '2026-09-01T00:00:00.000Z' },
  }
}

test('marks an existing spend as savings without changing legacy tax metadata', () => {
  const input = fixture({
    id: 'expense-1',
    amount: 322_000,
    category: 'other',
    note: 'Bank transfer',
    date: '2026-09-10',
    createdAt: '2026-09-10T12:00:00.000Z',
    taxedAmount: 322_000,
    smsKey: 'sms-1',
  })

  const result = markExpenseAsSavings(
    input,
    'expense-1',
    new Date('2026-09-10T13:00:00.000Z'),
  )
  const corrected = result.expenses[0]!
  const beforeRemaining = survivalSnapshot(
    input.revenue,
    input.expenses,
    new Date('2026-09-10T13:00:00.000Z'),
  ).remaining
  const afterRemaining = survivalSnapshot(
    result.revenue,
    result.expenses,
    new Date('2026-09-10T13:00:00.000Z'),
  ).remaining

  assert.equal(corrected.category, 'savings')
  assert.equal(corrected.kind, 'savings')
  assert.equal(corrected.note, 'Bank transfer')
  assert.equal(corrected.smsKey, 'sms-1')
  assert.equal(corrected.taxedAmount, undefined)
  assert.deepEqual(result.selfTax, input.selfTax)
  assert.equal(afterRemaining, beforeRemaining)
  assert.equal(result.revenue.entries[0]?.amount, 678_000)
})

test('does not alter savings, self-tax, or missing rows', () => {
  const savings = fixture({
    id: 'saving-1',
    amount: 322_000,
    category: 'savings',
    kind: 'savings',
    note: 'Already saving',
    date: '2026-09-10',
    createdAt: '2026-09-10T12:00:00.000Z',
  })
  assert.equal(markExpenseAsSavings(savings, 'saving-1'), savings)
  assert.equal(markExpenseAsSavings(savings, 'missing'), savings)

  const selfTax = fixture({
    id: 'tax-1',
    amount: 5_000,
    category: 'self_tax',
    kind: 'self_tax',
    note: 'Self-tax',
    date: '2026-09-10',
    createdAt: '2026-09-10T12:00:00.000Z',
  })
  assert.equal(markExpenseAsSavings(selfTax, 'tax-1'), selfTax)
})
