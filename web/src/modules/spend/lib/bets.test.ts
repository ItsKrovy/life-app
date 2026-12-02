import { strict as assert } from 'node:assert'
import test from 'node:test'
import { startOfDay } from 'date-fns'
import { createDefaultAppData, type AppData, type BankTransaction, type Expense } from '../types'
import {
  betSummary, betSummaryForPeriod, betWithdrawalCandidates, betWorkflow, linkBetWithdrawal, pendingBets, recordBetOutcome,
  removeBet, requestBetWithdrawal, setBet, startNextBet,
} from './bets'
import { normalizeAppData } from './appData'
import { cashSpentInWindow, totalOnDate } from './stats'
import { mergeAppData } from './merge'
import { diffActionLogs } from './action-log'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'

const now = new Date('2026-11-06T12:00:00Z')
const expense: Expense = { id: 'bet', amount: 10000, category: 'other', note: 'Bet', date: '2026-11-06', createdAt: now.toISOString() }
const fixture = () => ({ ...createDefaultAppData(), expenses: [expense] })
const later = new Date('2026-11-06T14:00:00Z')

function bankRow(id: string, amount: number, occurredAt: string, direction: BankTransaction['direction'] = 'income'): BankTransaction {
  return { id, amount, direction, occurredAt, recordedAt: occurredAt, date: occurredAt.slice(0, 10), balance: 30000, note: '' }
}

test('pending and won bets exclude spending, retain cash outflow, and never credit balance', () => {
  const base = fixture()
  const pending = setBet(base, expense.id, 1.61, 'pending', now)
  const won = setBet(pending, expense.id, 1.61, 'won', now)
  for (const data of [pending, won]) {
    assert.equal(totalOnDate(data.expenses, now), 0)
    assert.equal(cashSpentInWindow(data.expenses, {}, startOfDay(now), now), 10000)
    assert.deepEqual(data.revenue, base.revenue)
    assert.deepEqual(data.bankTransactions, base.bankTransactions)
  }
  assert.equal(betSummary(pending).winRate, null)
  assert.equal(betSummary(pending).atRisk, 10000)
  assert.equal(betSummary(won).expectedReturns, 16100)
  assert.equal(betSummary(won).net, 6100)
  assert.equal(betSummary(won).winRate, 100)
  assert.equal(diffActionLogs(base, won, { source: 'ui', at: now.toISOString() }).some((log) => log.detail?.includes('Тоглоом won')), true)
})

test('lost stakes count once on original day and outcomes can be corrected', () => {
  const lost = setBet(fixture(), expense.id, 1.61, 'lost', now)
  assert.equal(totalOnDate(lost.expenses, now), 10000)
  assert.equal(betSummary(lost).net, -10000)
  const corrected = setBet(lost, expense.id, 1.61, 'won', now)
  assert.equal(totalOnDate(corrected.expenses, now), 0)
  assert.equal(betSummary(corrected).lossesCount, 0)
})

test('archived unresolved bets survive normalization, settle, and appear only once', () => {
  const pending = setBet(fixture(), expense.id, 1.61, 'pending', now)
  pending.archives = [{ id: 'archive', archivedAt: now.toISOString(), expenses: pending.expenses,
    revenue: pending.revenue, loans: [], selfTax: pending.selfTax, budget: pending.budget }]
  pending.expenses = []
  const won = normalizeAppData(setBet(pending, expense.id, 1.61, 'won', now))
  assert.equal(betSummary(won).expectedReturns, 16100)
  assert.equal(betSummary(won).pending.length, 0)
  assert.equal(won.archives[0].expenses[0].bet?.status, 'won')
  assert.equal(diffActionLogs(pending, won, { source: 'ui' }).some((e) => e.title === 'Архивчилсан бооцоо шинэчлэгдсэн'), true)
})

test('sync merges a bet outcome with an unrelated expense added on another device', () => {
  const base = setBet(fixture(), expense.id, 1.61, 'pending', now)
  const local = setBet(base, expense.id, 1.61, 'lost', now)
  const remote = { ...base, expenses: [...base.expenses, { ...expense, id: 'other' }] }
  const merged = mergeAppData({ base, local, remote, localUpdatedAt: local.updatedAt, remoteUpdatedAt: remote.updatedAt })
  assert.equal(merged.expenses.length, 2)
  assert.equal(merged.expenses.find((e) => e.id === expense.id)?.bet?.status, 'lost')
})

test('reject invalid odds and transfer classifications', () => {
  for (const odds of [0, 1, -1, NaN, Infinity]) assert.throws(() => setBet(fixture(), expense.id, odds, 'pending'))
  const data = fixture()
  data.expenses = [{ ...expense, kind: 'savings' }]
  assert.throws(() => setBet(data, expense.id, 1.61, 'pending'))
})

test('net combines actual lost stakes with profit on wins, and removing a mistaken flag restores spending', () => {
  let data = setBet(fixture(), expense.id, 1.61, 'won', now)
  data.expenses.push({ ...expense, id: 'loss', amount: 20000 })
  data = setBet(data, 'loss', 2, 'lost', now)
  assert.equal(betSummary(data).net, -13900)
  assert.equal(betSummary(data).winRate, 50)
  assert.equal(betSummary(data).staked, 30000)
  const cleared = removeBet(data, expense.id)
  assert.equal(totalOnDate(cleared.expenses, now), 30000)
  assert.equal(betSummary(cleared).bets.length, 1)
})

test('mobile full snapshots include bet statistics while notification payloads stay compact', () => {
  const data = setBet(fixture(), expense.id, 1.61, 'won', now)
  const snapshot = buildMobileSnapshot({ spend: data, savings: null, now })
  assert.equal(snapshot.spend.betting.net, 6100)
  assert.equal(snapshot.spend.todayTotal, 0)
  assert.equal(snapshot.spend.transactions[0].bet?.status, 'won')
  assert.equal('betting' in buildRealtimePayload(snapshot).spend, false)
})

test('confirmed payout survives a reload and funds a separately identified wager', () => {
  const flagged = setBet(fixture(), expense.id, 1.61, 'pending', now)
  const won = recordBetOutcome(flagged, expense.id, expense.id, 'won', 17500.25, later)
  const reloaded = normalizeAppData(JSON.parse(JSON.stringify(won)))
  assert.equal(betWorkflow(reloaded.expenses[0])?.phase, 'decision')
  assert.equal(betWorkflow(reloaded.expenses[0])?.available, 17500.25)
  assert.equal(betSummary(reloaded).net, 7500.25)
  assert.equal(pendingBets(reloaded).length, 0)
  assert.throws(() => removeBet(reloaded, expense.id))
  assert.throws(() => startNextBet(reloaded, expense.id, expense.id, 17500.26, later))

  const replay = startNextBet(reloaded, expense.id, expense.id, 13000.05, later)
  const second = betWorkflow(replay.expenses[0])!.sessions[1]
  assert.notEqual(second.id, expense.id)
  assert.equal(second.stake, 13000.05)
  assert.equal(pendingBets(replay).length, 1)
  assert.equal(betSummary(replay).atRisk, 13000.05)
  assert.equal(replay.expenses.length, 1)
  assert.equal(replay.bankTransactions, reloaded.bankTransactions)
  assert.equal(startNextBet(replay, expense.id, expense.id, 13000.05, later), replay)
  assert.throws(() => recordBetOutcome(replay, expense.id, expense.id, 'lost', undefined, later))

  const lost = recordBetOutcome(replay, expense.id, second.id, 'lost', undefined, later)
  assert.equal(betWorkflow(lost.expenses[0])?.phase, 'decision')
  assert.equal(betWorkflow(lost.expenses[0])?.available, 4500.2)
  assert.equal(betSummary(lost).net, -5499.8)
  assert.equal(betSummary(lost).staked, 23000.05)
  assert.equal(totalOnDate(lost.expenses, now), 0)
  assert.equal(cashSpentInWindow(lost.expenses, {}, startOfDay(now), later), 10000)

  const last = startNextBet(lost, expense.id, second.id, 4500.2, later)
  const final = recordBetOutcome(last, expense.id, betWorkflow(last.expenses[0])!.sessions[2].id, 'lost', undefined, later)
  assert.equal(betWorkflow(final.expenses[0])?.phase, 'concluded')
  assert.equal(betSummary(final).net, -10000)
})

test('withdrawal waits for explicit bank credit selection and links it without changing balances', () => {
  const debit = bankRow('debit', 10000, now.toISOString(), 'expense')
  const recent = bankRow('newer', 15990, '2026-11-08T09:00:00Z')
  const amountMatch = bankRow('amount-match', 16000, '2026-11-07T06:00:00Z')
  const tooEarly = bankRow('too-early', 16000, '2026-11-06T11:59:59Z')
  const base = { ...fixture(), expenses: [{ ...expense, smsKey: debit.id }], bankTransactions: [recent, debit, amountMatch, tooEarly] }
  const flagged = setBet(base, expense.id, 1.61, 'pending', now)
  const won = recordBetOutcome(flagged, expense.id, expense.id, 'won', 16000, later)
  const waiting = requestBetWithdrawal(won, expense.id, expense.id, later)
  const reloaded = normalizeAppData(JSON.parse(JSON.stringify(waiting)))
  assert.equal(betWorkflow(reloaded.expenses[0])?.phase, 'withdrawal')
  assert.deepEqual(betWithdrawalCandidates(reloaded, reloaded.expenses[0]).map(({ id }) => id), [amountMatch.id, recent.id])
  assert.throws(() => linkBetWithdrawal(reloaded, expense.id, debit.id, later))
  assert.throws(() => linkBetWithdrawal(reloaded, expense.id, tooEarly.id, later))
  const linked = linkBetWithdrawal(reloaded, expense.id, recent.id, later)
  assert.equal(betWorkflow(linked.expenses[0])?.phase, 'concluded')
  assert.equal(betWorkflow(linked.expenses[0])?.withdrawalTransactionId, recent.id)
  assert.equal(linked.bankTransactions, reloaded.bankTransactions)
  assert.equal(linked.revenue, reloaded.revenue)
  assert.equal(linked.dailyBalances, reloaded.dailyBalances)
  assert.equal(linked.incomeBetFlags?.find(({ id }) => id === recent.id)?.flagged, true)
  assert.equal(linkBetWithdrawal(linked, expense.id, recent.id, later), linked)
})

test('merge keeps an outcome when the underlying stake moves into a cycle archive', () => {
  const base = setBet(fixture(), expense.id, 1.61, 'pending', now)
  const local = recordBetOutcome(base, expense.id, expense.id, 'won', 18000, later)
  const remote = { ...base, expenses: [], archives: [{ id: 'archive', archivedAt: later.toISOString(), expenses: base.expenses,
    revenue: base.revenue, loans: [], selfTax: base.selfTax, budget: base.budget }] }
  const merged = mergeAppData({ base, local, remote, localUpdatedAt: later.toISOString(), remoteUpdatedAt: later.toISOString() })
  assert.equal(merged.expenses.length, 0)
  assert.equal(merged.archives.length, 1)
  assert.equal(betWorkflow(merged.archives[0].expenses[0])?.available, 18000)
  assert.equal(betSummary(merged).bets.length, 1)
})

test('two concurrent confirmations cannot close different wagers with the same bank credit', () => {
  const receipt = bankRow('one-credit', 18000, '2026-11-07T06:00:00Z')
  const second = { ...expense, id: 'another' }
  let base: AppData = { ...fixture(), expenses: [expense, second], bankTransactions: [receipt] }
  for (const { id } of base.expenses) {
    base = requestBetWithdrawal(recordBetOutcome(setBet(base, id, 1.61, 'pending', now), id, id, 'won', 18000, later), id, id, later)
  }
  const first = linkBetWithdrawal(base, expense.id, receipt.id, later)
  assert.throws(() => linkBetWithdrawal(first, second.id, receipt.id, later))
  const after = new Date(later.getTime() + 1000)
  const remote = linkBetWithdrawal(base, second.id, receipt.id, after)
  const editedAt = new Date(after.getTime() + 1000)
  const local = setBet(first, expense.id, 1.62, 'won', editedAt)
  const merged = mergeAppData({ base, local, remote, localUpdatedAt: editedAt.toISOString(), remoteUpdatedAt: after.toISOString() })
  assert.equal(betWorkflow(merged.expenses.find(({ id }) => id === expense.id)!)?.withdrawalTransactionId, receipt.id)
  assert.equal(betWorkflow(merged.expenses.find(({ id }) => id === second.id)!)?.phase, 'withdrawal')
})

test('current period stats bucket a wager by the bank date and a repeat by the Mongolia placement date', () => {
  const initial = { ...expense, date: '2026-12-01', createdAt: '2026-11-30T15:59:00Z' }
  const olderExpenses = [
    { ...expense, id: 'prior-month', amount: 5000, date: '2026-11-30' },
    { ...expense, id: 'earlier-in-year', amount: 3000, date: '2026-04-01' },
    { ...expense, id: 'prior-year', amount: 2000, date: '2025-12-31' },
  ]
  const monthlyWinAt = new Date('2026-12-01T02:00:00Z')
  // It is already Monday December 7 in Mongolia, although UTC is Sunday.
  const replayAt = new Date('2026-12-06T16:01:00Z')
  const current = new Date('2026-12-06T16:10:00Z')
  let data = { ...fixture(), expenses: [initial, ...olderExpenses] }
  for (const { id } of olderExpenses) data = setBet(data, id, 2, 'lost', monthlyWinAt)
  data = setBet(data, initial.id, 2, 'pending', monthlyWinAt)
  data = recordBetOutcome(data, initial.id, initial.id, 'won', 18000, monthlyWinAt)
  data = startNextBet(data, initial.id, initial.id, 3000, replayAt)

  const week = betSummaryForPeriod(data, 'week', current)
  assert.deepEqual(week.bets.map(({ id }) => id), [initial.id])
  assert.deepEqual(week.pending.map(({ id }) => id), [initial.id])
  assert.equal(week.staked, 3000)
  assert.equal(week.atRisk, 3000)
  assert.equal(week.wins, 0)
  assert.equal(week.winRate, null)

  const month = betSummaryForPeriod(data, 'month', current)
  assert.equal(month.staked, 13000)
  assert.equal(month.wins, 1)
  assert.equal(month.expectedReturns, 18000)
  assert.equal(month.net, 8000)

  const year = betSummaryForPeriod(data, 'year', current)
  assert.equal(year.staked, 21000)
  assert.equal(year.lossesCount, 2)
  assert.equal(year.net, 0)
  assert.deepEqual(betSummaryForPeriod(data, 'all', current), betSummary(data))
  assert.equal(betSummary(data).staked, 23000)

  const sunday = betSummaryForPeriod(data, 'week', new Date('2026-12-06T15:59:59Z'))
  assert.equal(sunday.staked, 15000)
  assert.equal(sunday.atRisk, 0)
})

test('Mongolia midnight starts the new year and month without truncating a week that spans both years', () => {
  const previousYear = { ...expense, id: 'previous', amount: 200, date: '2026-12-31' }
  const currentYear = { ...expense, id: 'current', amount: 400, date: '2027-01-01' }
  const cutoff = new Date('2026-12-31T16:00:00Z')
  let data = { ...fixture(), expenses: [previousYear, currentYear] }
  data = setBet(data, previousYear.id, 2, 'lost', cutoff)
  data = setBet(data, currentYear.id, 2, 'lost', cutoff)

  assert.equal(betSummaryForPeriod(data, 'week', cutoff).losses, 600)
  assert.equal(betSummaryForPeriod(data, 'month', cutoff).losses, 400)
  assert.equal(betSummaryForPeriod(data, 'year', cutoff).losses, 400)
  assert.equal(betSummaryForPeriod(data, 'year', new Date(cutoff.getTime() - 1)).losses, 200)
})
