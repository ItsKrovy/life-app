import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultAppData, type AppData } from '../types'
import { normalizeAppData } from './appData'
import { createDefaultSubscriptionsData } from '@/modules/subscriptions/lib/types'
import { addExpense } from './apply-expense'
import { survivalWithBillHold } from './bill-hold'
import { recordExpenseRefund } from './refund-expense'
import { spendPreview } from './spend-preview'
import { applyNewBalance, createCycleArchive } from './archive'
import { bankBalanceOn, recordDailyBankBalance, transactionRows } from './bank-ledger'
import { buildBalanceComparison } from './balance-comparison'
import { diffActionLogs, liveCycleLogAmounts } from './action-log'
import { allocateExpense, applyLoanChange, replaceAllocationExpense } from './finance-allocation'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { resetSpendWindow, resetWindowPreview, restoreSpendWindow } from './reset-window'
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

test('marking two day-three debits rebases the full payday plan without creating recovery days', () => {
  const salary = receive(createDefaultAppData(), 'credited', '2026-11-22', 3_000_000, 3_000_000, 'Salary').data
  const day = '2026-11-24'
  const now = at(day)
  const shopping = receive(salary, 'debited', '2026-11-23', 100_000, 2_900_000, 'SHOP').data
  assert.equal(buildMobileSnapshot({ spend: salary, now: at('2026-11-22') }).spend.dailyLimit, 100_000)
  assert.equal(buildMobileSnapshot({ spend: shopping, now: at('2026-11-23') }).spend.dailyLimit, 100_000)
  const deposit = receive(shopping, 'debited', day, 500_000, 2_400_000)
  const payment = receive(deposit.data, 'debited', day, 500_000, 1_900_000)
  const debit = deposit.expense!
  const before = buildMobileSnapshot({ spend: payment.data, now }).spend
  assert.ok(before.recoveryDays! > 0)
  const saved = replaceAllocationExpense(payment.data, debit, allocateExpense(debit, 'savings',
    { targetId: 'account', operationId: 'deposit' }, debit.amount))
  assert.equal(buildMobileSnapshot({ spend: saved, now }).spend.dailyLimit, 83_333)
  const linked = applyLoanChange({ ...saved, loans: [
    { id: 'loan', amount: 500_000, note: 'fixture', dueDate: day, createdAt: now.toISOString() },
  ] }, { action: 'pay-loan', operationId: 'payment', targetId: 'loan', expense: payment.expense! }, now.toISOString(), day)
  const data = normalizeAppData(JSON.parse(JSON.stringify(linked)))
  const snapshot = buildMobileSnapshot({ spend: data, now })
  const view = snapshot.spend
  assert.equal(view.survival.remaining, 1_900_000)
  assert.equal(view.survival.remaining, before.survival.remaining)
  assert.equal(view.survival.dailySurvival, 1_900_000 / 28)
  assert.equal(view.survival.baselineDaily, 2_000_000 / 30)
  assert.equal(view.dailyLimit, 66_666)
  assert.equal(liveCycleLogAmounts(data, survivalWithBillHold(data, now)).dailyLimit, view.dailyLimit)
  assert.equal(view.todayTotal, 0)
  assert.equal(view.leftover?.spent, 100_000)
  assert.equal(view.leftover?.daysElapsed, 3)
  assert.equal(view.leftover?.cashDeficit, 0)
  assert.equal(view.recoveryDays, 0)
  assert.equal(view.foresee[0].underLimit, true)
  assert.equal(view.canSpend, 100_000)
  assert.deepEqual(view.survival.usage, { spent: 100_000, savings: 500_000, loanPayments: 500_000, bills: 0,
    used: 1_100_000, total: 3_000_000, percent: 37 })
  assert.equal(buildRealtimePayload(snapshot).spend.dailyLimit, 66_666)
  assert.equal(resetWindowPreview(data, 0, now)?.recoveryDays, 0)
  const preview = (amount: number) => spendPreview({ ...data, amount, dailyLimit: view.dailyLimit, now })
  assert.equal(preview(100_000).recovery, 0)
  assert.equal(preview(100_001).recovery, 1)
  const reset = resetSpendWindow(data, { paydayKeep: 0, now })
  assert.equal(survivalWithBillHold(reset, now).baselineDaily, 1_900_000 / 28)
  assert.equal(survivalWithBillHold(restoreSpendWindow(reset, now), now).baselineDaily, 2_000_000 / 30)
  assert.deepEqual(data.bankTransactions, payment.data.bankTransactions)
})

test('automatic transfers are already in the bank balance and a later link does not deduct them again', () => {
  const day = '2026-10-27'
  const saved = receive(active(), 'debited', day, 10_000.25, 89_999.75, 'Savings')
  const paid = receive(saved.data, 'debited', day, 19_999.75, 70_000, 'MONPAPOS').data
  const linked = replaceAllocationExpense(paid, saved.expense!, allocateExpense(saved.expense!, 'savings',
    { targetId: 'account', operationId: 'deposit' }, 10_000.25))
  for (const spend of [paid, linked]) {
    const view = buildMobileSnapshot({ spend, now: at(day) }).spend
    assert.equal(view.survival.baselineDaily, 70_000 / 31)
    assert.equal(view.survival.usage?.percent, 30)
    assert.equal(view.recoveryDays, 0)
  }
})

test('an income reset only subtracts transfers posted after its receipt, even in the same second', () => {
  const day = '2026-10-27'
  const early = receive(active(), 'debited', day, 40_000, 60_000, 'MONPAPOS').data
  const reset = receive(early, 'credited', day, 200_000, 260_000).data
  const saved = receive(reset, 'debited', day, 52_000, 208_000, 'Savings').data
  const view = buildMobileSnapshot({ spend: saved, now: at(day) }).spend
  assert.equal(view.survival.usage?.used, 92_000)
  assert.equal(view.dailyLimit, 8_000)
  assert.equal(view.recoveryDays, 0)
})

test('usage includes posted savings and loan payments once without increasing everyday spending', () => {
  const reset = receive(active(), 'credited', '2026-10-27', 360_000, 460_000).data
  const purchase = receive(reset, 'debited', '2026-10-28', 190_000, 270_000, 'SHOP').data
  const loan = receive(purchase, 'debited', '2026-10-29', 143_500, 126_500, 'MONPAPOS').data
  const saved = receive(loan, 'debited', '2026-10-30', 100_000, 26_500, 'Savings').data
  const now = at('2026-10-30')
  const before = structuredClone(saved)
  const plan = survivalWithBillHold(saved, now)
  assert.equal(survivalWithBillHold(purchase, now).usage?.percent, 41)
  assert.equal(plan.budgetReset?.balance, 460_000)
  assert.equal(plan.baselineDaily, (460_000 - 143_500 - 100_000) / 26)
  assert.equal(plan.spentThisCycle, 190_000)
  assert.equal(plan.remaining, 26_500)
  assert.deepEqual(plan.usage, { spent: 190_000, savings: 100_000, loanPayments: 143_500, bills: 0,
    used: 433_500, total: 460_000, percent: 94 })
  const full = buildMobileSnapshot({ spend: saved, now })
  assert.equal(full.spend.balanceComparison.currentBalance, 26_500)
  assert.equal(full.spend.monthTotal, 190_000)
  assert.equal(full.spend.monthlyCap, 460_000)
  assert.deepEqual(full.spend.survival.usage, plan.usage)
  assert.equal('usage' in buildRealtimePayload(full).spend.survival, false)
  assert.deepEqual(saved, before)
  const restarted = resetSpendWindow(saved, { paydayKeep: 0, now })
  assert.equal(survivalWithBillHold(restarted, now).usage?.used, 0)
  assert.equal(survivalWithBillHold(saved, at('2026-11-22')).usage, undefined)
})

test('repayment followed by borrowing or an ordinary credit keeps usage and counts incoming cash once', () => {
  const loan = receive(active(), 'debited', '2026-10-27', 60_000, 40_000, 'MONPAPOS').data
  for (const note of ['Loan disbursement', 'Зээлийн олголт', 'TRANSFER']) {
    const credit = receive(loan, 'credited', '2026-10-28', 80_000, 120_000, note).data
    const plan = survivalWithBillHold(credit, at('2026-10-28'))
    assert.deepEqual(plan.usage, { spent: 0, savings: 0, loanPayments: 60_000, bills: 0,
      used: 60_000, total: 180_000, percent: 33 })
    assert.equal(plan.remaining, 120_000)
    assert.equal(plan.budgetReset !== undefined, note === 'TRANSFER')
    assert.equal(credit.loans.length, 0)
  }
  const longCycle = { ...loan, revenue: { ...loan.revenue, endDate: '2026-11-30' } }
  const proceeds = receive(longCycle, 'credited', '2026-11-22', 3_000_000, 3_040_000, 'Loan proceeds')
  assert.equal(proceeds.startedCycle, undefined)
  assert.equal(proceeds.data.archives.length, 0)
  assert.equal(survivalWithBillHold(proceeds.data, at('2026-11-22')).usage?.loanPayments, 60_000)
})

test('a reservation is not a transfer, and a later matching receipt counts only once', () => {
  const cycle = applyNewBalance(createDefaultAppData(), { amount: 100_000, endDate: '2026-11-21',
    saveThisMonth: true, now: at('2026-10-22') })
  assert.equal(survivalWithBillHold(cycle, at('2026-10-22')).usage?.savings, 0)
  const linked = receive(cycle, 'debited', '2026-10-23', 10_000, 90_000, 'Savings').data
  assert.equal(linked.expenses.length, 1)
  assert.equal(survivalWithBillHold(linked, at('2026-10-23')).usage?.savings, 10_000)
  const laterWindow = { ...linked, revenue: { ...linked.revenue, spendFrom: '2026-10-23',
    countSpendAfter: '2026-10-23T06:00:00.000Z' } }
  assert.equal(survivalWithBillHold(laterWindow, at('2026-10-23')).usage?.savings, 10_000)
  assert.equal(survivalWithBillHold(linked, at('2026-10-22')).usage?.savings, 0)
})

test('usage handles an empty budget, a deficit and soft resets without inventing transactions', () => {
  const now = at('2026-10-27')
  const data = active()
  data.revenue.paydayKeep = 100_000
  assert.equal(survivalWithBillHold(data, now).usage?.percent, null)
  const purchase = addExpense(data, { amount: 1200, category: 'food', note: '', date: '2026-10-27' }, now).data
  const plan = survivalWithBillHold(purchase, now)
  assert.equal(plan.remaining, -1200)
  assert.equal(plan.usage?.percent, 100)
  assert.equal(plan.usage?.used, 1200)
  const start = resetSpendWindow(purchase, { paydayKeep: 0, now })
  const later = addExpense(start, { amount: 100, category: 'food', note: '', date: '2026-10-27' }, at('2026-10-27', '13')).data
  assert.equal(survivalWithBillHold(later, now).usage?.spent, 100)
})

test('an existing higher SMS balance funds all six days immediately, without saving or replaying the receipt', () => {
  const now = at('2026-11-16')
  const data = receive(active(), 'debited', '2026-11-16', 8_000, 180_001.50, 'SHOP').data
  assert.equal(data.archives.length, 0)
  assert.equal(data.missingAmounts, 0)
  assert.equal(data.revenue.entries[0]?.openingBalance, 100_000)
  // Older clients refused an increase from a debit, leaving a stale budget.
  data.revenue.entries[0]!.amount = 100_000
  for (const saved of [data, { ...data, dailyBalances: [] }, { ...data, bankTransactions: [] }]) {
    const before = structuredClone(saved)
    const plan = survivalWithBillHold(saved, now)
    assert.equal(plan.daysLeft, 6)
    assert.equal(plan.remaining, 180_001.50)
    assert.equal(plan.dailySurvival, 30_000.25)
    const full = buildMobileSnapshot({ spend: saved, now })
    assert.equal(full.spend.balanceComparison.currentBalance, plan.remaining)
    assert.equal(full.spend.survival.remaining, plan.remaining)
    assert.equal(full.spend.dailyLimit, Math.floor((180_001.50 + 8_000) / 31))
    assert.equal(buildRealtimePayload(full).spend.survival.dailySurvival, plan.dailySurvival)
    assert.equal(spendPreview({ ...saved, amount: 6_000, dailyLimit: plan.dailySurvival, now }).survival.dailySurvival, 29_000.25)
    assert.deepEqual(saved, before)
  }
})

test('only manual changes after the SMS adjust available cash until a newer receipt replaces them', () => {
  const day = '2026-11-16'
  const older = addExpense(active(), { amount: 500, date: day, category: 'food', note: '' }, at(day, '08')).data
  const first = receive(older, 'debited', day, 8_000, 92_000.50, 'SHOP')
  const manual = addExpense(first.data, { amount: 1_250.25, date: day, category: 'food', note: '' }, at(day, '13')).data
  const refund = recordExpenseRefund(manual, first.expense!.id, 100, at(day, '14'))
  const now = at(day, '15')
  assert.equal(survivalWithBillHold(refund, now).remaining, 90_850.25)
  const reset = resetSpendWindow(refund, { paydayKeep: 500, now })
  assert.equal(survivalWithBillHold(reset, now).remaining, 90_350.25)
  const newer = applySms(reset, message('debited', day, 2_000, 88_850.25, 'SHOP'), now).data
  assert.equal(survivalWithBillHold(newer, now).remaining, 88_350.25)
  const late = applySms(newer, message('debited', day, 500, 120_000), now, undefined, at(day, '11').toISOString())
  assert.equal(survivalWithBillHold(late.data, now).remaining, 88_350.25)
  assert.equal(survivalWithBillHold(newer, at('2026-11-17')).dailySurvival, 88_350.25 / 5)
})

test('payday keep and unpaid essentials are held once, including after tracking is paused', () => {
  const day = '2026-11-16'
  const data = active()
  data.settings.trackingEnabled = false
  data.revenue.paydayKeep = 3_000
  const next = receive(data, 'debited', day, 5_000, 150_000.75).data
  const bills = createDefaultSubscriptionsData()
  bills.bills.push({ id: 'bill', name: 'Test', amount: 9_000, category: 'Other', frequency: 'monthly',
    nextDue: day, anchorDay: 16, paused: false, autopay: false, essential: true, notes: '' })
  const plan = survivalWithBillHold(next, at(day), bills)
  assert.equal(plan.remaining, 138_000.75)
  assert.equal(plan.dailySurvival, 138_000.75 / 6)
  assert.equal(next.expenses.length, 0)
  assert.equal(buildBalanceComparison(next, at(day)).currentBalance, 150_000.75)
})

test('a prior receipt cannot replace a new manual opening or revive an ended cycle', () => {
  const day = '2026-11-16'
  const data = receive(active(), 'debited', day, 8_000, 92_000.50).data
  const manual = applyNewBalance(data, { amount: 60_000, saveThisMonth: false, now: at(day, '13'), endDate: '2026-11-21' })
  assert.equal(survivalWithBillHold(manual, at(day, '14')).dailySurvival, 10_000)
  const delayed = applySms(manual, message('debited', day, 1_000, 91_000.50), at(day, '14'),
    undefined, '2026-11-16T12:30:00Z')
  assert.equal(delayed.data.bankTransactions?.length, 2)
  assert.deepEqual(delayed.data.revenue, manual.revenue)
  assert.equal(survivalWithBillHold(delayed.data, at(day, '14')).dailySurvival, 10_000)
  assert.equal(survivalWithBillHold(data, at('2026-11-22')).status, 'awaiting_balance')
  const empty = receive(data, 'debited', '2026-11-17', 92_000.50, 0).data
  assert.equal(survivalWithBillHold(empty, at('2026-11-17')).dailySurvival, 0)
})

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
