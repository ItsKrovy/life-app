import { strict as assert } from 'node:assert'
import test from 'node:test'
import { startOfDay } from 'date-fns'
import { createDefaultAppData, type Expense } from '../types'
import { betSummary, removeBet, setBet } from './bets'
import { normalizeAppData } from './appData'
import { cashSpentInWindow, totalOnDate } from './stats'
import { mergeAppData } from './merge'
import { diffActionLogs } from './action-log'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'

const now = new Date('2026-11-06T12:00:00Z')
const expense: Expense = { id: 'bet', amount: 10000, category: 'other', note: 'Bet', date: '2026-11-06', createdAt: now.toISOString() }
const fixture = () => ({ ...createDefaultAppData(), expenses: [expense] })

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
