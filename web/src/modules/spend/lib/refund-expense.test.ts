import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createDefaultAppData, type AppData, type Expense } from '../types'
import { diffActionLogs, groupActionLogs, liveCycleLogAmounts, normalizeActionLogDoc } from './action-log'
import { normalizeAppData } from './appData'
import { addExpense } from './apply-expense'
import { applyNewBalance } from './archive'
import { buildLifetimeCache } from './lifetime-cache'
import { lifetimeSummary } from './lifetime'
import { mergeAppData } from './merge'
import { buildMobileSnapshot } from './mobile-snapshot'
import { recordExpenseRefund, setExpenseRefunded } from './refund-expense'
import { resetSpendWindow, restoreSpendWindow } from './reset-window'
import { recalculateHardLimit, survivalSnapshot } from './revenue'
import { applySelfTaxOnDelete, isTaxableExpense } from './selfTax'
import { applySms } from './sms'
import { biggestExpense, categoryBreakdown, thisMonthTotal, thisWeekTotal, totalOnDate } from './stats'

const now = new Date('2026-10-24T12:00:00Z')
const credit = '110*****02 has been credited with 100,000.00. Date: 2026-10-24. Remarks: Game refund Balance: 1,000,000.00,'

function fixture(): AppData {
  return addExpense({
    ...createDefaultAppData(),
    updatedAt: '2026-10-24T10:00:00Z',
    revenue: {
      payday: 22, setupMode: 'balance', spendFrom: '2026-10-01', endDate: '2026-10-31',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-01', createdAt: '2026-10-01T00:00:00Z' }],
    },
    budget: { dailyLimit: 100_000, updatedAt: '2026-10-01T00:00:00Z' },
  }, {
    id: 'game', amount: 100_000, category: 'entertainment', note: 'Game', date: '2026-10-24',
    createdAt: '2026-10-24T10:00:00Z', smsKey: 'original-debit',
  }, now).data
}

function remaining(data: AppData, at = now): number {
  return survivalSnapshot(data.revenue, data.expenses, at).remaining
}

test('a full refund removes spending and unpaid self-tax but keeps the purchase and cash debit', () => {
  const input = fixture()
  const result = setExpenseRefunded(input, 'game', true, now)
  const expense = result.expenses[0]!
  assert.equal(expense.refundedAt, now.toISOString())
  assert.equal(expense.refundedTax, 15_000)
  assert.equal(expense.amount, 100_000)
  assert.equal(expense.note, 'Game')
  assert.equal(expense.smsKey, 'original-debit')
  assert.equal(result.selfTax.accrued, 0)
  assert.equal(isTaxableExpense(expense), false)
  assert.equal(totalOnDate(result.expenses, now), 0)
  assert.equal(thisWeekTotal(result.expenses, now), 0)
  assert.equal(thisMonthTotal(result.expenses, now), 0)
  assert.equal(biggestExpense(result.expenses), null)
  assert.deepEqual(categoryBreakdown(result.expenses, new Date('2026-10-01'), now), [])
  assert.equal(remaining(result), remaining(input))
  assert.deepEqual(result.revenue, input.revenue)
  assert.deepEqual(result.budget, input.budget)
  assert.equal(recalculateHardLimit(1_000_000, '2026-10-31', result.revenue, result.expenses, now), 112_500)
  assert.equal(lifetimeSummary(result, now).totalSpend, 0)
  assert.equal(lifetimeSummary(result, now).spendCount, 0)
  assert.equal(buildLifetimeCache(result, now).summary.highestSpend, null)
  assert.equal(buildMobileSnapshot({ spend: result, now }).spend.todayTotal, 0)
  assert.equal(buildMobileSnapshot({ spend: result, now }).spend.expenses[0]?.refundedAt, now.toISOString())
  assert.equal(input.expenses[0]?.refundedAt, undefined)
})

for (const smsFirst of [false, true]) {
  test(`bank credit updates cash once with refund ${smsFirst ? 'after' : 'before'} SMS`, () => {
    let data = fixture()
    if (smsFirst) data = applySms(data, credit, now).data
    data = setExpenseRefunded(data, 'game', true, now)
    assert.equal(remaining(data), smsFirst ? 1_000_000 : 900_000)
    if (!smsFirst) data = applySms(data, credit, now).data
    assert.equal(remaining(data), 1_000_000)
    assert.equal(data.missingAmounts, 0)
    assert.equal(data.expenses.length, 1)
    assert.equal(thisMonthTotal(data.expenses, now), 0)
    const retry = applySms(data, credit, now)
    assert.equal(retry.duplicate, true)
    assert.equal(remaining(retry.data), 1_000_000)
    const undone = setExpenseRefunded(data, 'game', false, now)
    assert.equal(remaining(undone), 1_000_000)
    assert.equal(thisMonthTotal(undone.expenses, now), 100_000)
    assert.equal(undone.selfTax.accrued, 15_000)
  })
}

test('a later debit still reconciles cash and fees correctly while a refund is pending', () => {
  const pending = setExpenseRefunded(fixture(), 'game', true, now)
  const next = applySms(pending,
    '110*****02 has been debited with 20,000.00. Date: 2026-10-24. Remarks: Lunch Balance: 879,000.00,', now).data
  assert.equal(remaining(next), 879_000)
  assert.equal(next.missingAmounts, 1_000)
  assert.equal(thisMonthTotal(next.expenses, now), 20_000)
})

test('undo and repeated requests restore exactly the tax that was reversed', () => {
  for (const accrued of [0, 5_000, 15_000, 25_000]) {
    const input = { ...fixture(), selfTax: { accrued, rate: 15 } }
    const refunded = setExpenseRefunded(input, 'game', true, now)
    assert.equal(refunded.selfTax.accrued, Math.max(0, accrued - 15_000))
    assert.equal(setExpenseRefunded(refunded, 'game', true, now), refunded)
    assert.deepEqual(applySelfTaxOnDelete(refunded.selfTax, refunded.expenses[0]!), refunded.selfTax)
    const restored = setExpenseRefunded(refunded, 'game', false, now)
    assert.equal(restored.selfTax.accrued, accrued)
    assert.deepEqual(restored.expenses, input.expenses)
    assert.equal(setExpenseRefunded(restored, 'game', false, now), restored)
  }
})

test('refunds preserve cash with reserves, overspending, reset windows, and expired cycles', () => {
  const base = fixture()
  const reserved = { ...base, revenue: { ...base.revenue, saveThisMonth: true, savePercent: 10, paydayKeep: 20_000, selfTaxDeducted: 10_000 } }
  const overdrawn = { ...base, revenue: { ...base.revenue, entries: base.revenue.entries.map(e => ({ ...e, amount: 10_000 })) } }
  const reset = resetSpendWindow(base, { paydayKeep: 20_000, now })
  for (const input of [base, reserved, overdrawn, reset]) {
    for (const at of [now, new Date('2026-11-02T12:00:00Z')]) {
      const refunded = setExpenseRefunded(input, 'game', true, at)
      assert.equal(remaining(refunded, at), remaining(input, at))
      assert.equal(survivalSnapshot(refunded.revenue, refunded.expenses, at).spentThisCycle, 0)
    }
  }
  const refunded = setExpenseRefunded(base, 'game', true, now)
  assert.equal(remaining(resetSpendWindow(refunded, { paydayKeep: 20_000, now })), 880_000)
  assert.equal(remaining(restoreSpendWindow(setExpenseRefunded(reset, 'game', true, now), now)), 900_000)
  const nextCycle = applyNewBalance(refunded, { amount: 900_000, endDate: '2026-11-30', saveThisMonth: false, now })
  assert.equal(nextCycle.archives[0]?.expenses[0]?.refundedAt, now.toISOString())
  assert.equal(lifetimeSummary(nextCycle, now).totalSpend, 0)
})

test('transfers and linked bills cannot be refunded; legacy purchases remain supported', () => {
  for (const patch of [
    { kind: 'savings' }, { category: 'savings' }, { kind: 'self_tax' },
    { kind: 'loan' }, { kind: 'reserved' }, { billOccurrenceId: 'bill:date' },
  ] as Partial<Expense>[]) {
    const input = fixture()
    input.expenses[0] = { ...input.expenses[0]!, ...patch }
    assert.equal(setExpenseRefunded(input, 'game', true, now), input)
  }
  const input = fixture()
  assert.equal(setExpenseRefunded(input, 'missing', true, now), input)
  delete input.expenses[0]!.taxedAmount
  assert.equal(setExpenseRefunded(input, 'game', true, now).selfTax.accrued, 15_000)
  const result = normalizeAppData(JSON.parse(JSON.stringify(setExpenseRefunded(fixture(), 'game', true, now))))
  assert.equal(result.expenses[0]?.refundedTax, 15_000)
  assert.equal(thisMonthTotal(result.expenses, now), 0)
  assert.equal(normalizeAppData({ ...input, expenses: [{ ...input.expenses[0], refundedAt: 'invalid', refundedTax: 15_000 }] }).expenses[0]?.refundedAt, undefined)
})

test('merging simultaneous refunds reverses tax once and preserves concurrent bank credits and new expenses', () => {
  const base = { ...fixture(), selfTax: { accrued: 50_000, rate: 15 } }
  const local = setExpenseRefunded(base, 'game', true, now)
  const remote = setExpenseRefunded(base, 'game', true, new Date(now.getTime() + 1000))
  const merge = (left: AppData, right: AppData, ancestor = base) => mergeAppData({
    base: ancestor, local: left, remote: right,
    localUpdatedAt: '2026-10-24T12:00:00Z', remoteUpdatedAt: '2026-10-24T12:00:01Z',
  })
  assert.equal(merge(local, remote).selfTax.accrued, 35_000)
  const credited = merge(local, applySms(base, credit, now).data)
  assert.equal(credited.expenses[0]?.refundedAt, now.toISOString())
  assert.equal(remaining(credited), 1_000_000)
  const purchase = addExpense(base, { id: 'lunch', amount: 20_000, category: 'food', note: 'Lunch', date: '2026-10-24' }, now).data
  assert.equal(merge(local, purchase).selfTax.accrued, 38_000)
  assert.equal(merge(local, purchase).expenses.length, 2)
  const unrefunded = setExpenseRefunded(local, 'game', false, now)
  assert.equal(merge(unrefunded, unrefunded, local).selfTax.accrued, 50_000)
})

test('action history records refund and undo with correct spending deltas', () => {
  const input = fixture()
  const refunded = setExpenseRefunded(input, 'game', true, now)
  const restored = setExpenseRefunded(refunded, 'game', false, now)
  const added = diffActionLogs({ ...input, expenses: [], selfTax: { accrued: 0, rate: 15 } }, input, { source: 'ui' })
  const refundLogs = diffActionLogs(input, refunded, { source: 'ui', at: now.toISOString() })
  const undoLogs = diffActionLogs(refunded, restored, { source: 'ui', at: new Date(now.getTime() + 1000).toISOString() })
  assert.equal(refundLogs.find(e => e.type === 'expense_refunded')?.amounts?.spent, -100_000)
  assert.equal(undoLogs.find(e => e.type === 'expense_refund_undone')?.amounts?.spent, 100_000)
  assert.equal(liveCycleLogAmounts(refunded).spent ?? 0, 0)
  assert.equal(groupActionLogs([...added, ...refundLogs], 'cycle')[0]?.amounts.spent, 0)
  assert.equal(groupActionLogs([...added, ...refundLogs, ...undoLogs], 'cycle')[0]?.amounts.spent, 100_000)
  assert.equal(normalizeActionLogDoc({ entries: [...refundLogs, ...undoLogs] }).entries.filter(e => e.type.startsWith('expense_refund')).length, 2)
  const serverRefund = diffActionLogs(input, refunded, { source: 'ui', at: '2026-10-24T12:00:02Z' })
  const serverUndo = diffActionLogs(refunded, restored, { source: 'ui', at: '2026-10-24T12:00:03Z' })
  assert.equal(serverRefund.find(e => e.type === 'expense_refunded')?.id, refundLogs.find(e => e.type === 'expense_refunded')?.id)
  assert.equal(serverUndo[0]?.id, undoLogs[0]?.id)
  const imported = diffActionLogs({ ...input, expenses: [] }, refunded, { source: 'ui' })
  assert.equal(groupActionLogs(imported, 'cycle')[0]?.amounts.spent, 0)
  const deleted = diffActionLogs(refunded, { ...refunded, expenses: [] }, { source: 'ui' })
  assert.equal(deleted.find(e => e.type === 'expense_deleted')?.amounts?.spent, 0)
})

test('manual receipts add exactly the entered amount without an SMS or a new purchase', () => {
  for (const amount of [75_000, 100_000, 125_000, 97_253.42]) {
    const input = fixture()
    const refunded = recordExpenseRefund(input, 'game', amount, now)
    assert.equal(remaining(refunded), 900_000 + amount)
    assert.equal(refunded.expenses.length, 1)
    assert.equal(refunded.expenses[0]?.amount, 100_000)
    assert.equal(refunded.expenses[0]?.refundAmount, amount)
    assert.equal(refunded.expenses[0]?.refundReceivedOn, '2026-10-24')
    assert.equal(thisMonthTotal(refunded.expenses, now), 0)
    assert.equal(refunded.selfTax.accrued, 0)
    assert.deepEqual(refunded.revenue, input.revenue)
    assert.equal(recordExpenseRefund(refunded, 'game', amount, now), refunded)
    const mobile = buildMobileSnapshot({ spend: refunded, now })
    assert.equal(mobile.spend.survival.remaining, 900_000 + amount)
    assert.equal(mobile.spend.expenses[0]?.refundAmount, amount)
    const undone = setExpenseRefunded(refunded, 'game', false, now)
    assert.equal(remaining(undone), 900_000)
    assert.equal(undone.selfTax.accrued, 15_000)
    assert.equal(undone.expenses[0]?.refundAmount, undefined)
    assert.equal(setExpenseRefunded(undone, 'game', false, now), undone)
  }
})

test('editing the received amount changes cash by its delta and keeps the receipt date', () => {
  const refunded = recordExpenseRefund(fixture(), 'game', 90_000, now)
  const later = new Date('2026-10-25T12:00:00Z')
  const edited = recordExpenseRefund(refunded, 'game', 85_000, later)
  assert.equal(remaining(edited, later), 985_000)
  assert.equal(edited.expenses[0]?.refundReceivedOn, '2026-10-24')
  assert.equal(edited.selfTax.accrued, 0)
  const increased = recordExpenseRefund(edited, 'game', 110_000, later)
  assert.equal(remaining(increased, later), 1_010_000)
  assert.equal(increased.selfTax.accrued, 0)
  assert.equal(remaining(setExpenseRefunded(increased, 'game', false, later), later), 900_000)
})

test('manual refunds survive resets, repeated resets, restore, and undo on either side of a reset', () => {
  for (const refundFirst of [false, true]) {
    for (const amount of [90_000, 2_000_000]) {
      let data = fixture()
      if (refundFirst) data = recordExpenseRefund(data, 'game', amount, now)
      data = resetSpendWindow(data, { paydayKeep: 20_000, now })
      if (!refundFirst) data = recordExpenseRefund(data, 'game', amount, now)
      assert.equal(remaining(data), 880_000 + amount)
      data = resetSpendWindow(data, { paydayKeep: 30_000, now })
      assert.equal(remaining(data), 870_000 + amount)
      const edited = recordExpenseRefund(data, 'game', amount + 10_000, now)
      assert.equal(remaining(edited), 880_000 + amount)
      assert.equal(remaining(restoreSpendWindow(edited, now)), 910_000 + amount)
      assert.equal(remaining(setExpenseRefunded(edited, 'game', false, now)), 870_000)
    }
  }
})

test('returned cash does not repeat savings deductions, is timed to receipt, and does not carry into a new balance', () => {
  const input = fixture()
  input.revenue = { ...input.revenue, saveThisMonth: true, savePercent: 10, paydayKeep: 20_000, selfTaxDeducted: 10_000 }
  const later = new Date('2026-10-25T12:00:00Z')
  const refunded = recordExpenseRefund(input, 'game', 90_000, later)
  assert.equal(remaining(refunded, now), remaining(input, now))
  assert.equal(remaining(refunded, later), remaining(input, later) + 90_000)
  assert.equal(survivalSnapshot(refunded.revenue, refunded.expenses, later).savingsReserved, 100_000)
  const next = applyNewBalance(refunded, { amount: 900_000, endDate: '2026-11-30', saveThisMonth: false, now: later })
  assert.equal(next.archives[0]?.expenses[0]?.refundAmount, 90_000)
  assert.equal(remaining(next, later), 880_000)
})

test('a later bank debit reconciles manual returned cash and fees without crediting the refund again', () => {
  const manual = recordExpenseRefund(fixture(), 'game', 90_000, now)
  const debit = '110*****02 has been debited with 20,000.00. Date: 2026-10-24. Remarks: Lunch Balance: 969,000.00,'
  const result = applySms(manual, debit, now)
  assert.equal(remaining(result.data), 969_000)
  assert.equal(result.data.missingAmounts, 1_000)
  assert.equal(remaining(applySms(result.data, debit, now).data), 969_000)
  assert.equal(remaining(setExpenseRefunded(result.data, 'game', false, now)), 879_000)
})

test('manual receipts merge once by purchase id, including different simultaneous refunds', () => {
  const base = addExpense(fixture(), { id: 'lunch', amount: 20_000, category: 'food', note: 'Lunch', date: '2026-10-24' }, now).data
  const local = recordExpenseRefund(base, 'game', 90_000, now)
  const merge = (remote: AppData) => mergeAppData({ base, local, remote,
    localUpdatedAt: '2026-10-24T12:00:00Z', remoteUpdatedAt: '2026-10-24T12:00:01Z' })
  assert.equal(remaining(merge(recordExpenseRefund(base, 'game', 90_000, now))), 970_000)
  assert.equal(remaining(merge(recordExpenseRefund(base, 'game', 80_000, now))), 960_000)
  assert.equal(remaining(merge(recordExpenseRefund(base, 'lunch', 10_000, now))), 980_000)
})

test('invalid receipts are rejected; legacy refunds and malformed cached fields never invent cash', () => {
  for (const value of [0, -1, NaN, Infinity, 0.001]) {
    assert.throws(() => recordExpenseRefund(fixture(), 'game', value, now), /greater than zero/)
  }
  const legacy = setExpenseRefunded(fixture(), 'game', true, now)
  assert.equal(remaining(normalizeAppData(legacy)), 900_000)
  assert.equal(remaining(recordExpenseRefund(legacy, 'game', 90_000, now)), 990_000)
  const receipt = recordExpenseRefund(fixture(), 'game', 90_000, now)
  assert.equal(remaining(normalizeAppData(JSON.parse(JSON.stringify(receipt)))) , 990_000)
  for (const patch of [{ refundAmount: -1 }, { refundAmount: 0.001 }, { refundAmount: Infinity }, { refundReceivedOn: '2026-02-31' }, { refundedAt: undefined }]) {
    const invalid = normalizeAppData({ ...receipt, expenses: [{ ...receipt.expenses[0], ...patch }] })
    assert.equal(remaining(invalid), 900_000)
    assert.equal(invalid.expenses[0]?.refundAmount, undefined)
  }
})

test('action logs describe actual returned cash, edits and reversals without losing spending deltas', () => {
  const base = fixture()
  const refunded = recordExpenseRefund(base, 'game', 90_000, now)
  const created = diffActionLogs(base, refunded, { source: 'ui' }).find(row => row.type === 'expense_refunded')!
  assert.equal(created.amounts?.amount, 90_000)
  assert.equal(created.meta?.balanceChange, 90_000)
  assert.equal(created.amounts?.remaining, undefined)
  assert.equal(created.amounts?.spent, -100_000)
  const edited = recordExpenseRefund(refunded, 'game', 85_000, now)
  const changed = diffActionLogs(refunded, edited, { source: 'ui' }).find(row => row.title === 'Refund amount updated')!
  assert.equal(changed.meta?.balanceChange, -5_000)
  assert.equal(changed.meta?.refundAmount, 85_000)
  const undone = setExpenseRefunded(edited, 'game', false, now)
  const reversed = diffActionLogs(edited, undone, { source: 'ui' }).find(row => row.type === 'expense_refund_undone')!
  assert.equal(reversed.meta?.balanceChange, -85_000)
  assert.equal(reversed.amounts?.spent, 100_000)
  const laterEdit = recordExpenseRefund(edited, 'game', 90_000, new Date(now.getTime() + 1000))
  const repeatEdit = recordExpenseRefund(laterEdit, 'game', 85_000, new Date(now.getTime() + 2000))
  const repeated = diffActionLogs(laterEdit, repeatEdit, { source: 'ui' }).find(row => row.title === 'Refund amount updated')!
  assert.notEqual(repeated.id, changed.id)
  const serverCopy = diffActionLogs(laterEdit, repeatEdit, { source: 'ui', at: '2026-10-24T13:00:00Z' })
    .find(row => row.title === 'Refund amount updated')!
  assert.equal(serverCopy.id, repeated.id)
})
