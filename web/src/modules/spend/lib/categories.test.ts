import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDefaultAppData, getCategory, getSpendCategories, type AppData, type Category } from '../types'
import { normalizeAppData } from './appData'
import { categoryForSmsRemarks, deleteCategory, normalizeCategories, saveCategory } from './categories'
import { applySms } from './sms'
import { mergeAppData } from './merge'
import { buildMobileSnapshot, buildRealtimePayload } from './mobile-snapshot'
import { diffActionLogs } from './action-log'
import { applyNewBalance } from './archive'

const now = new Date('2026-11-07T04:00:00Z')
const groceries: Category = { id: 'groceries', label: 'Groceries', emoji: '🥬', color: '#22c55e', smsRemarks: ['NOMIN', 'emart', 'ДЭЛГҮҮР'] }
const cycle = (): AppData => ({ ...createDefaultAppData(), updatedAt: now.toISOString(), revenue: {
  payday: 22, setupMode: 'balance', spendFrom: '2026-11-01', endDate: '2026-11-30',
  entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' }],
} })
const sms = (remarks: string, credited = false) => `110*****02 has been ${credited ? 'credited' : 'debited'} with 10000.25. Date: 2026-11-07. Remarks: ${remarks} Balance: 989999.75,`

test('custom categories and remark rules survive storage round trips and cycle resets', () => {
  const data = saveCategory(cycle(), groceries)
  const normalized = normalizeAppData(JSON.parse(JSON.stringify(data)))
  assert.equal(getCategory('groceries', normalized.settings).label, 'Groceries')
  assert.equal(getSpendCategories(normalized.settings).length, 8)
  assert.equal(categoryForSmsRemarks(normalized.settings, 'POS NOMIN 0001'), 'groceries')
  const next = applyNewBalance(normalized, { amount: 1_000_000, endDate: '2026-12-01', saveThisMonth: false, now })
  assert.deepEqual(next.settings.categories, normalized.settings.categories)
  assert.equal(getSpendCategories(createDefaultAppData().settings).length, 7)
})

test('SMS matching uses literal fragments, Unicode, folded case and spaces, and the longest match', () => {
  let data = saveCategory(cycle(), groceries)
  data = saveCategory(data, { id: 'coffee', label: 'Coffee', emoji: '☕', color: '#123456', smsRemarks: ['NOMIN COFFEE', 'a.b'] })
  for (const remark of ['pos nOmIn 1', 'ＥＭＡＲＴ', 'Дэлгүүр 01']) assert.equal(categoryForSmsRemarks(data.settings, remark), 'groceries')
  assert.equal(categoryForSmsRemarks(data.settings, '  POS NOMIN   COFFEE 001 '), 'coffee')
  assert.equal(categoryForSmsRemarks(data.settings, 'shop a.b terminal'), 'coffee')
  assert.equal(categoryForSmsRemarks(data.settings, 'shop axb terminal'), 'other')
  assert.equal(categoryForSmsRemarks(data.settings, ''), 'other')
  assert.equal(categoryForSmsRemarks(data.settings, 'unmatched'), 'other')
})

test('SMS assigns categories before returning the new expense and preserves bank receipts and accounting', () => {
  const base = saveCategory(cycle(), groceries)
  const message = sms('POS NOMIN')
  const result = applySms(base, message, now)
  const unmatched = applySms(cycle(), message, now)
  assert.equal(result.expense?.category, 'groceries')
  assert.equal(result.expense?.note, 'POS NOMIN')
  assert.equal(result.transaction?.note, 'POS NOMIN')
  assert.equal(result.transaction?.amount, 10000.25)
  assert.equal(result.transaction?.balance, 989999.75)
  assert.equal(result.data.selfTax.accrued, unmatched.data.selfTax.accrued)
  assert.deepEqual(result.data.revenue, unmatched.data.revenue)
  const duplicate = applySms(result.data, message, now)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.data.expenses.length, 1)
  assert.equal(duplicate.data.bankTransactions?.length, 1)
  const renamed = saveCategory(result.data, { ...groceries, label: 'Supermarket', smsRemarks: ['DIFFERENT'] })
  assert.equal(renamed.expenses[0]?.category, 'groceries')
  assert.deepEqual(renamed.bankTransactions, result.data.bankTransactions)
  assert.equal(getCategory(renamed.expenses[0]!.category, renamed.settings).label, 'Supermarket')
})

test('bill, transfer, income, tracking and closed-cycle handling retain priority', () => {
  const data = saveCategory(cycle(), { ...groceries, smsRemarks: ['NOMIN', 'OORIIN DANS KHOOR', 'to savings', 'MONPAPOS'] })
  assert.equal(applySms(data, sms('OORIIN DANS KHOOR'), now).expense?.category, 'savings')
  assert.equal(applySms(data, sms('to savings'), now).expense?.category, 'savings')
  assert.equal(applySms(data, sms('MONPAPOS'), now).expense?.kind, 'loan')
  const bill = applySms(data, sms('NOMIN'), now, { billId: 'bill', occurrenceId: 'bill:2026-11-07', name: 'Bill', dueDate: '2026-11-07', essential: true, matchedBy: 'remarks' })
  assert.equal(bill.expense?.category, 'bills')
  assert.equal(bill.expense?.kind, 'reserved')
  const credit = applySms(data, sms('NOMIN', true), now)
  assert.equal(credit.expense, null)
  assert.equal(credit.transaction?.direction, 'income')
  const off = applySms({ ...data, settings: { ...data.settings, trackingEnabled: false } }, sms('NOMIN'), now)
  assert.equal(off.skipped, 'tracking_off')
  assert.equal(off.expense, null)
  const ended = applySms({ ...data, revenue: { ...data.revenue, endDate: '2026-11-06' } }, sms('NOMIN'), now)
  assert.equal(ended.skipped, 'awaiting_cycle')
  assert.equal(ended.expense, null)
})

test('invalid imported rules cannot create system transfers or unsafe display colors', () => {
  const categories = normalizeCategories([null, {}, { ...groceries, id: 'savings' }, { ...groceries, id: 'self_tax' },
    { ...groceries, color: 'red;invalid', emoji: '', smsRemarks: ['', ' NOMIN ', 'nomin', 123] }])!
  assert.equal(categories.length, 1)
  assert.equal(categories[0]!.color, '#64748b')
  assert.equal(categories[0]!.emoji, '📦')
  assert.deepEqual(categories[0]!.smsRemarks, ['nomin'])
  assert.equal(normalizeCategories('invalid'), undefined)
})

test('category edits validate duplicate names and rules and preserve historical references', () => {
  const data = saveCategory(cycle(), groceries)
  assert.throws(() => saveCategory(data, { ...groceries, id: 'other-groceries' }), /name already exists/)
  assert.throws(() => saveCategory(data, { ...groceries, id: 'coffee', label: 'Coffee' }), /already assigned/)
  assert.throws(() => saveCategory(data, { ...groceries, id: 'savings' }), /cannot be edited/)
  assert.throws(() => deleteCategory(data, 'food'), /cannot be removed/)
  assert.equal(getSpendCategories(deleteCategory(data, 'groceries').settings).length, 7)
  const spent = applySms(data, sms('NOMIN'), now).data
  assert.throws(() => deleteCategory(spent, 'groceries'), /has expenses/)
  const archived = applyNewBalance(spent, { amount: 1_000_000, endDate: '2026-12-01', saveThisMonth: false, now })
  assert.throws(() => deleteCategory(archived, 'groceries'), /has expenses/)
})

test('concurrent SMS ingestion and settings edits preserve rules, receipts, and unrelated category edits', () => {
  const base = saveCategory(cycle(), groceries)
  const local = saveCategory(base, { ...groceries, label: 'Market' })
  const remote = applySms(saveCategory(base, { ...groceries, smsRemarks: ['EMART', 'NOMIN', 'NEW SHOP'] }), sms('NOMIN'), now).data
  const merged = mergeAppData({ base, local, remote, localUpdatedAt: '2026-11-07T04:02:00Z', remoteUpdatedAt: '2026-11-07T04:01:00Z' })
  assert.equal(getCategory('groceries', merged.settings).label, 'Market')
  assert.equal(categoryForSmsRemarks(merged.settings, 'NEW SHOP'), 'groceries')
  assert.equal(merged.expenses.length, 1)
  assert.equal(merged.bankTransactions?.length, 1)
  const other = saveCategory(base, { ...getCategory('food', base.settings), label: 'Eating out' })
  const together = mergeAppData({ base, local, remote: other, localUpdatedAt: local.updatedAt, remoteUpdatedAt: other.updatedAt })
  assert.equal(getCategory('food', together.settings).label, 'Eating out')
  assert.equal(getCategory('groceries', together.settings).label, 'Market')
  const removed = mergeAppData({ base, local: deleteCategory(base, 'groceries'), remote: base, localUpdatedAt: base.updatedAt, remoteUpdatedAt: base.updatedAt })
  assert.equal(getSpendCategories(removed.settings).some((category) => category.id === 'groceries'), false)
  const receivingDuringRemoval = mergeAppData({ base, local: deleteCategory(base, 'groceries'), remote: applySms(base, sms('NOMIN'), now).data,
    localUpdatedAt: '2026-11-07T04:02:00Z', remoteUpdatedAt: '2026-11-07T04:01:00Z' })
  assert.equal(getCategory(receivingDuringRemoval.expenses[0]!.category, receivingDuringRemoval.settings).label, 'Groceries')
})

test('full and compact mobile snapshots carry custom category labels without remark-rule payloads', () => {
  let data = saveCategory(cycle(), groceries)
  for (let i = 0; i < 80; i++) data = saveCategory(data, { ...groceries, id: `unused-${i}`, label: `Unused ${i}`, smsRemarks: [`unused merchant ${i}`] })
  data = applySms(data, sms('NOMIN'), now).data
  const snapshot = buildMobileSnapshot({ spend: data, now })
  const category = snapshot.spend.categories.find((category) => category.id === 'groceries')!
  assert.equal(category.label, 'Groceries')
  assert.equal(snapshot.spend.categoryBreakdown[0]!.label, 'Groceries')
  const compact = buildRealtimePayload(snapshot)
  assert.deepEqual(compact.spend.categories, [category])
  assert.equal(compact.addedExpenses[0]!.category, 'groceries')
  assert.ok(!JSON.stringify(compact).includes('smsRemarks'))
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 10240)
})

test('category configuration changes appear in the permanent settings action log', () => {
  const base = cycle()
  const changed = saveCategory(base, groceries)
  const entries = diffActionLogs(base, changed, { at: now.toISOString(), source: 'ui' })
  assert.ok(entries.some((entry) => entry.type === 'settings_changed' && entry.detail?.includes('Expense categories')))
})
