import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createDefaultAppData, isRecoveryIncome, type AppData } from '../types'
import { diffActionLogs, groupActionLogs, normalizeActionLogDoc } from './action-log'
import { normalizeAppData } from './appData'
import { addExpense } from './apply-expense'
import { applyNewBalance } from './archive'
import { transactionRows } from './bank-ledger'
import { lifetimeSummary } from './lifetime'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload, buildSpendView } from './mobile-snapshot'
import { setIncomeRecovered } from './recover-expense'
import { resetSpendWindow, resetWindowPreview, restoreSpendWindow } from './reset-window'
import { survivalSnapshot } from './revenue'
import { applySms } from './sms'
import { spendPreview } from './spend-preview'
import { biggestExpense, recoveryDays, recoverySnapshot, spendingExpenses, thisMonthTotal, totalOnDate, trackingPace } from './stats'

const now = new Date('2026-10-28T04:00:00Z')
const repayment = '110*****02 has been credited with 500,000.00. Date: 2026-10-28. Remarks: Loan repaid Balance: 900,000.00,'
function fixture(): AppData {
  let data: AppData = {
    ...createDefaultAppData(), updatedAt: now.toISOString(),
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-10-28', endDate: '2026-11-16',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-28', createdAt: now.toISOString() }] },
    budget: { dailyLimit: 50_000, updatedAt: now.toISOString() },
  }
  data = addExpense(data, { id: 'other-spend', amount: 200_000, category: 'shopping', note: 'Other spending', date: '2026-10-28' }, now).data
  return addExpense(data, { id: 'loan', amount: 400_000, category: 'other', note: 'Lent to friends', date: '2026-10-28' }, now).data
}
const received = (data = fixture()) => applySms(data, repayment, now).data
const incomeId = (data: AppData) => data.bankTransactions!.find(row => row.direction === 'income')!.id
const recover = (data: AppData) => setIncomeRecovered(data, incomeId(data), true, now)
const remaining = (data: AppData) => survivalSnapshot(data.revenue, data.expenses, now).remaining
function recovery(data: AppData, date = now) {
  const view = buildSpendView(data, date)
  return recoverySnapshot(trackingPace(data.expenses, view.dailyLimit, date), view.leftover, view.dailyLimit)
}

test('500k offsets the 400k loan and 100k of other spending, reducing a pre-existing 3-day recovery to 1', () => {
  const input = received()
  const beforeLoan = fixture()
  assert.equal(recovery({ ...beforeLoan, expenses: beforeLoan.expenses.filter(e => e.id !== 'loan') }).recoveryDays, 3)
  const result = recover(input)
  assert.equal(thisMonthTotal(result.expenses, now), 100_000)
  assert.equal(recovery(result).recoveryDays, 1)
  assert.equal(totalOnDate(result.expenses, now), 100_000)
  assert.equal(remaining(result), remaining(input))
  assert.deepEqual(result.revenue, input.revenue)
  assert.deepEqual(result.bankTransactions, input.bankTransactions)
  assert.deepEqual(result.selfTax, input.selfTax)
  assert.equal(result.expenses.find(e => e.id === 'loan')?.amount, 400_000)
  assert.equal(biggestExpense(result.expenses, now)?.id, 'loan')
  assert.equal(lifetimeSummary(result, now).totalSpend, 100_000)
  assert.equal(lifetimeSummary(result, now).spendCount, 2)
  assert.equal(thisMonthTotal(spendingExpenses(result.expenses), now), 100_000)
})

test('a credit above the opening balance automatically resets the budget and counts later spending', () => {
  const debitTime = new Date('2026-11-25T03:05:00')
  const creditTime = new Date(debitTime.getTime() + (19 * 60 + 38) * 1_000)
  const salary = applySms(createDefaultAppData(),
    '110*****02 has been credited with 3,800,000.00. Date: 2026-11-25. Remarks: Salary Balance: 3,800,000.00,',
    new Date('2026-11-25T02:00:00')).data
  const savings = applySms(salary,
    '110*****02 has been debited with 1,400,000.00. Date: 2026-11-25. Remarks: Savings Balance: 2,400,000.00,',
    new Date('2026-11-25T02:30:00')).data
  const base = applyNewBalance(savings, { amount: 2_400_000,
    endDate: '2026-12-24', saveThisMonth: false, now: new Date('2026-11-25T03:00:00') })
  const debit = applySms(base,
    '110*****02 has been debited with 1,400,000.00. Date: 2026-11-25. Remarks: Transfer Balance: 1,000,000.00,', debitTime).data
  const credit = applySms(debit,
    '110*****02 has been credited with 2,161,000.00. Date: 2026-11-25. Remarks: Transfer Balance: 3,161,000.00,', creditTime).data
  const unmarked = buildSpendView(credit, creditTime)
  assert.equal(unmarked.survival.spentThisCycle, 0)
  assert.equal(unmarked.survival.balance, 3_161_000)
  assert.equal(unmarked.survival.baselineDaily, 3_161_000 / 30)
  assert.equal(unmarked.todayTotal, 0)
  assert.equal(recovery(credit, creditTime).recoveryDays, 0)

  const recovered = normalizeAppData(setIncomeRecovered(credit, incomeId(credit), true, creditTime))
  const view = buildSpendView(recovered, creditTime)
  assert.equal(view.survival.spentThisCycle, 0)
  assert.equal(view.survival.remaining, 3_161_000)
  assert.equal(recovered.budget.dailyLimit, Math.round(3_161_000 / 30))
  assert.equal(view.dailyLimit, 3_161_000 / 30)
  assert.ok(view.dailyLimit > buildSpendView(debit, debitTime).dailyLimit)
  assert.equal(recovery(recovered, creditTime).recoveryDays, 0)
  assert.equal(resetWindowPreview(recovered, 0, creditTime)?.recoveryDays, 0)
  const mobile = buildMobileSnapshot({ spend: recovered, now: creditTime })
  assert.equal(mobile.spend.survival.spentThisCycle, 0)
  assert.equal(mobile.spend.leftover?.spent, 0)
  assert.equal(mobile.spend.leftover?.cashDeficit, 0)
  const realtime = buildRealtimePayload(mobile)
  assert.equal(realtime.spend.survival.spentThisCycle, 0)
  assert.equal(realtime.spend.dailyLimit, 3_161_000 / 30)
  assert.equal(recovery(setIncomeRecovered(recovered, incomeId(credit), false, creditTime), creditTime).recoveryDays, 0)

  const sameSecond = applySms(recovered,
    '110*****02 has been debited with 58,000.00. Date: 2026-11-25. Remarks: Food Balance: 3,103,000.00,', creditTime).data
  const laterDate = new Date('2026-11-27T12:00:00')
  const later = addExpense(sameSecond, { amount: 100_000, category: 'food', note: 'Later purchase', date: '2026-11-27' }, laterDate).data
  const snapshot = buildMobileSnapshot({ spend: later, now: laterDate })
  const progress = snapshot.spend.survival
  assert.equal(progress.spentThisCycle, 158_000)
  assert.equal(Math.round(progress.spentThisCycle / progress.spendable * 100), 5)
  assert.equal(progress.remaining, 3_003_000)
  assert.equal(snapshot.spend.leftover?.spent, 158_000)
  assert.equal(snapshot.spend.leftover?.daysElapsed, 3)
  assert.equal(recovery(later, laterDate).recoveryDays, 0)
  assert.equal(buildRealtimePayload(snapshot).spend.survival.spentThisCycle, 158_000)
  const legacy = { ...later, revenue: { ...later.revenue, entries: later.revenue.entries.map(entry => ({ ...entry, openingBalance: undefined })) } }
  assert.equal(buildSpendView(legacy, laterDate).survival.spentThisCycle, 158_000)
  assert.equal(buildSpendView(legacy, laterDate).survival.balance, 3_161_000)
})

test('ordinary income offsets spending only when selected; undo, SMS retry, and repeated toggles preserve cash', () => {
  const input = received()
  assert.equal(thisMonthTotal(input.expenses, now), 600_000)
  const result = recover(input)
  assert.equal(setIncomeRecovered(result, incomeId(result), true, now), result)
  const retry = applySms(result, repayment, now)
  assert.equal(retry.duplicate, true)
  assert.equal(remaining(retry.data), 900_000)
  assert.equal(thisMonthTotal(retry.data.expenses, now), 100_000)
  const undone = setIncomeRecovered(result, incomeId(result), false, now)
  assert.deepEqual(undone.expenses, input.expenses)
  assert.equal(remaining(undone), 900_000)
  assert.equal(setIncomeRecovered(undone, incomeId(undone), false, now), undone)
  assert.equal(setIncomeRecovered(input, 'missing', true, now), input)
})

test('a credit below the opening balance can offset logged spending while previews still require cash for future days', () => {
  const data = fixture()
  data.revenue.entries[0]!.openingBalance = 1_000_000
  const result = recover(received({ ...data, expenses: data.expenses.filter(e => e.id === 'loan') }))
  assert.equal(thisMonthTotal(result.expenses, now), -100_000)
  assert.equal(buildSpendView(result, now).survival.spentThisCycle, 0)
  assert.equal(totalOnDate(result.expenses, now), 0)
  const preview = spendPreview({ ...result, amount: 200_000, dailyLimit: 50_000, now })
  // The credit clears the spending deficit sooner, but does not add bank cash again.
  assert.equal(recoveryDays(100_000, 1, preview.survival.baselineDaily), 2)
  assert.equal(preview.survival.remaining, 700_000)
  assert.equal(preview.recovery, 4)
  const later = addExpense(result, { id: 'later', amount: 200_000, category: 'food', note: 'Later spend', date: '2026-10-29' }, new Date('2026-10-29T04:00:00Z')).data
  const laterDate = new Date('2026-10-29T04:00:00Z')
  assert.equal(thisMonthTotal(later.expenses, laterDate), 100_000)
  assert.equal(buildSpendView(later, laterDate).survival.spentThisCycle, 100_000)
})

test('income joins its receipt once and never becomes a spending notification on mobile or desktop', () => {
  const input = received()
  const result = recover(input)
  const rows = transactionRows(result.expenses, result.bankTransactions!)
  assert.equal(rows.length, 3)
  assert.equal(rows.find(row => row.bank?.direction === 'income')?.kind, 'recovery')
  const mobile = buildMobileSnapshot({ spend: result, now })
  assert.equal(mobile.spend.monthTotal, 100_000)
  assert.equal(mobile.spend.survival.spentThisCycle, 100_000)
  assert.equal(mobile.spend.survival.remaining, 900_000)
  assert.equal(mobile.spend.survival.usage?.total, 1_000_000)
  assert.equal(mobile.spend.survival.usage?.percent, 10)
  assert.equal(mobile.spend.transactions.filter(isRecoveryIncome).length, 1)
  assert.equal(mobile.spend.expenses.some(isRecoveryIncome), false)
  assert.equal(isRecoveryIncome(mobile.spend.latestExpense!), false)
})

test('normalization, resets and archives retain recovery without trusting forged receipt amounts', () => {
  const result = recover(received())
  const normalized = normalizeAppData({ ...result, expenses: result.expenses.map(e => isRecoveryIncome(e) ? { ...e, amount: 999_999, date: '2026-01-01' } : e) })
  assert.equal(thisMonthTotal(normalized.expenses, now), 100_000)
  assert.equal(normalized.expenses.find(isRecoveryIncome)?.amount, 500_000)
  assert.equal(normalizeAppData({ ...result, bankTransactions: [] }).expenses.some(isRecoveryIncome), false)
  const reset = resetSpendWindow(result, { paydayKeep: 0, now })
  assert.equal(remaining(reset), remaining(result))
  assert.equal(survivalSnapshot(reset.revenue, reset.expenses, now).spentThisCycle, 0)
  assert.equal(remaining(setIncomeRecovered(reset, incomeId(reset), false, now)), remaining(result))
  assert.equal(thisMonthTotal(restoreSpendWindow(reset, now).expenses, now), 100_000)
  const next = normalizeAppData(applyNewBalance(result, { amount: 900_000, endDate: '2026-11-30', saveThisMonth: false, now }))
  assert.equal(next.archives[0]?.expenses.filter(isRecoveryIncome).length, 1)
  assert.equal(setIncomeRecovered(next, incomeId(next), true, now), next)
  assert.equal(lifetimeSummary(next, now).totalSpend, 100_000)
})

test('concurrent selections merge to one credit while preserving other spending and self-tax', () => {
  const base = received()
  const local = recover(base)
  const merge = (remote: AppData) => mergeAppData({ base, local, remote,
    localUpdatedAt: now.toISOString(), remoteUpdatedAt: new Date(now.getTime() + 1000).toISOString() })
  const merged = merge(setIncomeRecovered(base, incomeId(base), true, new Date(now.getTime() + 1000)))
  assert.equal(merged.expenses.filter(isRecoveryIncome).length, 1)
  assert.equal(thisMonthTotal(merged.expenses, now), 100_000)
  assert.equal(merged.selfTax.accrued, base.selfTax.accrued)
  const purchase = addExpense(base, { id: 'coffee', amount: 10_000, category: 'food', note: 'Coffee', date: '2026-10-28' }, now).data
  assert.equal(thisMonthTotal(merge(purchase).expenses, now), 110_000)
})

test('logs retain full income credits and undo with stable IDs and correct cycle totals', () => {
  const base = received()
  const result = recover(base)
  const undone = setIncomeRecovered(result, incomeId(result), false, now)
  const added = diffActionLogs({ ...base, expenses: [] }, base, { source: 'ui' })
  const recovered = diffActionLogs(base, result, { source: 'ui' })
  const restored = diffActionLogs(result, undone, { source: 'ui' })
  const entry = recovered.find(e => e.type === 'income_recovered')!
  assert.equal(entry.amounts?.spent, -500_000)
  assert.equal(restored.find(e => e.type === 'income_recovery_undone')?.amounts?.spent, 500_000)
  assert.equal(groupActionLogs([...added, ...recovered], 'cycle')[0]?.amounts.spent, 100_000)
  assert.equal(groupActionLogs([...added, ...recovered, ...restored], 'cycle')[0]?.amounts.spent, 600_000)
  assert.equal(normalizeActionLogDoc({ entries: recovered }).entries.find(e => e.type === 'income_recovered')?.id, entry.id)
  assert.equal(diffActionLogs(base, result, { source: 'ui', at: '2026-10-28T05:00:00Z' }).find(e => e.type === 'income_recovered')?.id, entry.id)
})
