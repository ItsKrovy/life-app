import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createDefaultAppData, type AppData } from '../types'
import { setIncomeBetFlag } from './income-bet'
import { normalizeAppData } from './appData'
import { mergeAppData } from './merge'
import { transactionRows } from './bank-ledger'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { diffActionLogs } from './action-log'
import { betSummary } from './bets'
import { setIncomeRecovered } from './recover-expense'
import { applyNewBalance } from './archive'

const now = new Date('2026-11-06T12:00:00Z')
function fixture(): AppData {
  return { ...createDefaultAppData(), updatedAt: now.toISOString(), bankTransactions: [{
    id: 'income', direction: 'income', amount: 16100, balance: 100000,
    date: '2026-11-06', occurredAt: now.toISOString(), recordedAt: now.toISOString(), note: 'Bank credit',
  }] }
}

test('bet income is a reversible label with no financial, recovery, or bet-result effects', () => {
  const base = fixture()
  const before = buildMobileSnapshot({ spend: base, now }).spend
  const flagged = setIncomeBetFlag(base, 'income', true, now)
  assert.deepEqual({ ...flagged, incomeBetFlags: undefined }, { ...base, incomeBetFlags: undefined })
  assert.deepEqual(betSummary(flagged), betSummary(base))
  const after = buildMobileSnapshot({ spend: flagged, now }).spend
  assert.equal(after.transactions[0].betIncome, true)
  assert.deepEqual({ ...after, transactions: [] }, { ...before, transactions: [] })
  assert.equal('incomeBetFlags' in buildRealtimePayload(buildMobileSnapshot({ spend: flagged, now })).spend, false)
  const cleared = setIncomeBetFlag(flagged, 'income', false, now)
  assert.equal(transactionRows([], cleared.bankTransactions!, cleared.incomeBetFlags)[0].betIncome, false)
  assert.equal(diffActionLogs(base, flagged, { source: 'ui' })[0].title, 'Тоглоом гэж тэмдэглэгдсэн орлого')
  assert.equal(diffActionLogs(base, flagged, { source: 'ui' })[0].amounts, undefined)
})

test('labels persist through normalization, cycle changes and recovery toggles', () => {
  const flagged = normalizeAppData(setIncomeBetFlag(fixture(), 'income', true, now))
  assert.equal(flagged.incomeBetFlags?.[0].flagged, true)
  const recovered = setIncomeRecovered(flagged, 'income', true, now)
  assert.equal(transactionRows(recovered.expenses, recovered.bankTransactions!, recovered.incomeBetFlags)[0].betIncome, true)
  const cycle = applyNewBalance(flagged, { amount: 100000, endDate: '2026-11-22', receivedOn: '2026-11-06', saveThisMonth: false, now })
  assert.deepEqual(cycle.incomeBetFlags, flagged.incomeBetFlags)
})

test('cross-device merge retains labels and unflag revisions alongside unrelated edits', () => {
  const base = fixture()
  const local = setIncomeBetFlag(base, 'income', true, now)
  const remote = { ...base, settings: { ...base.settings, currency: 'USD' } }
  const merge = (ancestor: AppData, left: AppData, right: AppData) => mergeAppData({
    base: ancestor, local: left, remote: right, localUpdatedAt: now.toISOString(), remoteUpdatedAt: now.toISOString(),
  })
  const merged = merge(base, local, remote)
  assert.equal(merged.incomeBetFlags?.[0].flagged, true)
  assert.equal(merged.settings.currency, 'USD')
  const cleared = setIncomeBetFlag(merged, 'income', false, now)
  assert.equal(merge(merged, cleared, merged).incomeBetFlags?.[0].flagged, false)
})

test('rejects missing receipts and outgoing payments', () => {
  assert.throws(() => setIncomeBetFlag(fixture(), 'missing', true, now))
  const data = fixture()
  data.bankTransactions![0].direction = 'expense'
  assert.throws(() => setIncomeBetFlag(data, 'income', true, now))
})
