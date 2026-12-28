import { addDays, format } from 'date-fns'
import { changeBank } from './bank-switch.server'
import { applyNewBalance } from './archive'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { getDb, getSql } from '@/lib/db/client'
import { hash } from '@/lib/storage-protocol'
import { loadDocument, saveDocument } from '@/lib/db/storage'
import { calendarDateInTimeZone, nowInTimeZone } from '@/lib/timezone'
import { readSubscriptionsData } from '@/modules/subscriptions/lib/blob'
import { createDefaultSubscriptionsData, type Bill } from '@/modules/subscriptions/lib/types'
import { createDefaultAppData } from '../types'
import { loadActionLogs } from './action-log-blob'
import { ingestBankSms } from './sms-ingest'
import { loadSpendData, saveDailyBankBalance } from './spend-blob'
import { buildMobileSnapshot } from './mobile-snapshot'
import { ingestIncomingSms } from './incoming-sms'
import type { IncomingSms } from './sms'
import { saveCategory } from './categories'
import { loadSalaryLogs, salaryLogsSnapshot, saveLegacySalaryLogs } from './salary-log-blob'
import type { SalaryLog } from './salary-logs'
import { handleSalaryMobile } from './salary-mobile.server'

test('SMS ingestion and the morning snapshot persist atomically through real Postgres, without Pusher', async t => {
  const socket = createServer()
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve))
  const address = socket.address()
  assert.ok(address && typeof address === 'object')
  const port = address.port
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  const directory = await mkdtemp(join(tmpdir(), 'life-bank-ledger-'))
  const cert = join(directory, 'server.crt')
  const key = join(directory, 'server.key')
  execFileSync('openssl', ['req', '-new', '-x509', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' })
  await chmod(key, 0o600)
  const pg = new EmbeddedPostgres({ databaseDir: join(directory, 'db'), port, persistent: false,
    postgresFlags: ['-c', 'ssl=on', '-c', `ssl_cert_file=${cert}`, '-c', `ssl_key_file=${key}`],
    onLog: () => {}, onError: () => {} })
  const environment = { DATABASE_URL: `postgres://postgres:password@127.0.0.1:${port}/postgres`,
    DOCUMENT_STORAGE: 'legacy', PUSHER_APP_ID: '', PUSHER_APPID: '', app_id: '' }
  const previous = Object.fromEntries(Object.keys(environment).map(name => [name, process.env[name]]))
  Object.assign(process.env, environment)
  let connected = false
  try {
    await pg.initialise()
    await pg.start()
    connected = true
    const now = nowInTimeZone('Asia/Ulaanbaatar', new Date('2026-10-26T12:00:00Z'))
    const message = '110*****02 has been credited with 50,000.50. Date: 2026-10-26. Remarks: CASH BACK Balance: 150,000.57,'
    const body = { message, timestamp: '2026-10-26T12:00:00Z' }
    const copies = await Promise.all([ingestBankSms(body, now), ingestBankSms(body, now)])
    assert.ok(copies.every(copy => copy.status === 200 && copy.json.ok))
    assert.equal(copies.filter(copy => copy.json.duplicate).length, 1)
    assert.equal(copies.find(copy => !copy.json.duplicate)?.json.amount, 50_000.50)
    assert.equal(copies.find(copy => !copy.json.duplicate)?.json.direction, 'income')
    const morning = new Date('2026-10-28T00:05:00Z')
    await Promise.all([
      saveDailyBankBalance('2026-10-27', morning),
      ingestBankSms({ message: '110*****02 has been debited with 2,000.00. Date: 2026-10-28. Remarks: SHOP Balance: 148,000.57,',
        timestamp: '2026-10-28T00:01:00Z' }, nowInTimeZone('Asia/Ulaanbaatar', morning)),
    ])
    const saved = await loadSpendData()
    assert.equal(saved.bankTransactions?.length, 2)
    assert.equal(saved.dailyBalances?.find(row => row.id === '2026-10-27')?.balance, 150_000.57)
    assert.equal(saved.dailyBalances?.find(row => row.id === '2026-10-28')?.balance, 148_000.57)
    assert.equal((await saveDailyBankBalance('2026-10-27', morning)).status, 'already-recorded')
    const snapshot = buildMobileSnapshot({ spend: saved, now })
    assert.equal(snapshot.spend.transactions.length, 2)
    const logs = await getSql()`select payload from documents where pathname = 'spend/logs.json'`
    assert.ok(JSON.stringify(logs).includes('income_added'))

    // Exercise the real SMS endpoint's writes to both documents. Shared
    // MONPAPOS remarks must choose the closest amount, including non-essentials.
    const date = '2026-10-28'
    const bill: Bill = { id: 'small', name: 'Small loan', amount: 30_000, remarks: 'MONPAPOS',
      category: 'Other', frequency: 'monthly', nextDue: date, anchorDay: 28,
      paused: false, autopay: false, essential: false, notes: '' }
    const bills = { ...createDefaultSubscriptionsData(), bills: [bill,
      { ...bill, id: 'large', name: 'Large loan', amount: 70_000, essential: true },
      { ...bill, id: 'phone', name: 'Phone', amount: 50_000, remarks: 'PHONE PAYMENT' },
    ] }
    const spend = { ...createDefaultAppData(), revenue: { payday: 22, setupMode: 'balance' as const,
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-01', createdAt: '2026-10-01T00:00:00Z' }],
      endDate: '2026-10-31', spendFrom: '2026-10-01', saveThisMonth: false, savePercent: 0 } }
    await saveDocument('subscriptions/data.json', { data: bills })
    await saveDocument('spend/data.json', { data: spend })
    const received = nowInTimeZone('Asia/Ulaanbaatar', morning)
    const debit = (amount: number, balance: number, remarks = 'MONPAPOS') => ({
      message: `110*****02 has been debited with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${remarks} Balance: ${balance.toFixed(2)},`,
    })
    // Category settings survive a real storage round trip and are applied inside
    // the locked SMS write before snapshots or notifications can observe it.
    const categorized = saveCategory(spend, { id: 'groceries', label: 'Groceries', emoji: '🥬', color: '#22c55e', smsRemarks: ['NOMIN'] })
    await saveDocument('spend/data.json', { data: categorized })
    const merchant = debit(10_000, 990_000, 'POS NOMIN')
    const merchantCopies = await Promise.all([ingestBankSms(merchant, received), ingestBankSms(merchant, received)])
    assert.equal(merchantCopies.filter(result => result.json.duplicate).length, 1)
    const merchantSaved = await loadSpendData()
    assert.equal(merchantSaved.expenses.length, 1)
    assert.equal(merchantSaved.expenses[0]!.category, 'groceries')
    assert.equal(merchantSaved.bankTransactions?.[0]?.note, 'POS NOMIN')
    assert.equal(buildMobileSnapshot({ spend: merchantSaved, now: received }).spend.categories.find(category => category.id === 'groceries')?.label, 'Groceries')
    await saveDocument('spend/data.json', { data: spend })
    const first = debit(68_000, 932_000)
    const deliveries = await Promise.all([ingestBankSms(first, received), ingestBankSms(first, received)])
    assert.ok(deliveries.every(result => result.status === 200 && result.json.ok))
    assert.equal(deliveries.filter(result => result.json.duplicate).length, 1)
    let paid = await readSubscriptionsData()
    assert.deepEqual(paid.payments.map(p => p.billId), ['large'])
    assert.equal(paid.payments[0].amount, 68_000)
    assert.equal(paid.bills.find(b => b.id === 'large')?.nextDue, '2026-11-28')
    assert.equal((await loadSpendData()).expenses[0].kind, 'reserved')
    assert.equal((await ingestBankSms(debit(31_000, 901_000), received)).json.ok, true)
    paid = await readSubscriptionsData()
    assert.deepEqual(paid.payments.map(p => p.billId), ['large', 'small'])
    const loan = (await loadSpendData()).expenses.find(e => e.billId === 'small')
    assert.equal(loan?.kind, 'loan')
    // Explicit remarks also settle while Spend tracking is off.
    const tracking = await loadSpendData()
    await saveDocument('spend/data.json', { data: { ...tracking, settings: { ...tracking.settings, trackingEnabled: false } } })
    assert.equal((await ingestBankSms(debit(49_999.75, 851_000.25, 'POS phone payment'), received)).json.ok, true)
    paid = await readSubscriptionsData()
    assert.deepEqual(paid.payments.map(p => p.billId), ['large', 'small', 'phone'])
    assert.equal(paid.payments[2].amount, 49_999.75)
    const final = await loadSpendData()
    assert.equal(final.expenses.length, 2)
    assert.equal(final.bankTransactions?.length, 3)
    const updated = buildMobileSnapshot({ spend: final, subscriptions: paid, now: received })
    assert.ok(updated.bills?.items.every(b => b.nextDue === '2026-11-28'))

    // Utility inquiries update only the linked bill, never Spend or payment history.
    const electric: Bill = { ...bill, id: 'electricity', name: 'Electricity', amount: 50_000,
      essential: true, autopay: true, remarks: 'POWER BILL', nextDue: '2026-10-25', anchorDay: 25,
      electricityAccountCode: '2162264' }
    await saveDocument('subscriptions/data.json', { data: { ...paid, bills: [...paid.bills, electric] } })
    await saveDocument('spend/data.json', { data: spend })
    const beforeInquiry = await loadSpendData()
    const inquiry = (message: string, timestamp = '2026-10-17T02:00:00Z') => ({
      sender: '137004', number: '137004', message, timestamp,
    })
    const noBalance = inquiry('KOD: 2162264,tulburiin uldegdelgui baina. UBTsTS XK', '2026-10-15T02:00:00Z')
    assert.equal((await ingestIncomingSms(noBalance, received)).json.billFound, false)
    assert.equal((await readSubscriptionsData()).bills.find(b => b.id === electric.id)?.amount, 50_000)
    const positive = inquiry('KOD: 2162264,uldegdel: 6932MNT baina. Dans: Turiin bank 190034102100001164. UBT')
    const utilityDeliveries = await Promise.all([ingestIncomingSms(positive, received), ingestIncomingSms(positive, received)])
    assert.ok(utilityDeliveries.every(r => r.status === 200 && r.json.ok && r.json.billFound))
    assert.equal(utilityDeliveries.filter(r => r.json.duplicate).length, 1)
    const afterInquiry = await readSubscriptionsData()
    assert.equal(afterInquiry.bills.find(b => b.id === electric.id)?.amount, 6932)
    assert.equal(afterInquiry.bills.find(b => b.id === electric.id)?.nextDue, '2026-10-25')
    assert.deepEqual(afterInquiry.payments, paid.payments)
    assert.deepEqual(await loadSpendData(), beforeInquiry)
    const refreshedMobile = buildMobileSnapshot({ spend: beforeInquiry, subscriptions: afterInquiry, now: received })
    assert.equal(refreshedMobile.bills?.items.find(b => b.id === electric.id)?.amount, 6932)
    assert.equal(JSON.stringify(refreshedMobile).includes('2162264'), false)
    assert.equal((await ingestIncomingSms(noBalance, received)).json.skipped, 'older electricity reading')
    assert.equal((await ingestIncomingSms({ ...positive, sender: 'someone', number: 'someone' }, received)).status, 400)
    assert.equal((await ingestIncomingSms({ ...positive, timestamp: undefined }, received)).status, 400)
    assert.equal((await ingestIncomingSms(inquiry('KOD: 999,uldegdel: 6932MNT baina.'), received)).status, 422)

    // The bank debit remains the only automatic payment confirmation.
    const electricDebit = { message: '110*****02 has been debited with 6,932.00. Date: 2026-10-25. Remarks: POWER BILL Balance: 844,068.25,', timestamp: '2026-10-25T02:00:00Z' }
    assert.equal((await ingestIncomingSms(electricDebit, received)).json.ok, true)
    const electricPaid = await readSubscriptionsData()
    assert.equal(electricPaid.bills.find(b => b.id === electric.id)?.nextDue, '2026-11-25')
    assert.equal(electricPaid.payments.filter(p => p.billId === electric.id).length, 1)
    assert.equal((await ingestIncomingSms(electricDebit, received)).json.duplicate, true)
    assert.equal((await ingestIncomingSms({ ...electricDebit, number: 1900, timestamp: Date.parse(electricDebit.timestamp) } as unknown as IncomingSms, received)).json.duplicate, true)
    assert.equal((await ingestIncomingSms({ ...positive, number: 137004, timestamp: Date.parse(positive.timestamp) } as unknown as IncomingSms, received)).json.duplicate, true)
    const staleReply = await ingestIncomingSms({ ...positive, timestamp: '2026-10-24T02:00:00Z',
      message: positive.message.replace('6932MNT', '9000MNT') }, received)
    assert.equal(staleReply.json.updatedBill, false)
    assert.equal((await readSubscriptionsData()).bills.find(b => b.id === electric.id)?.amount, 6932)
    // TDB's remark-free format must use the same durable ingest path, but must
    // not settle an essential bill solely because its amount happens to match.
    const tdbTime = nowInTimeZone('Asia/Ulaanbaatar', new Date('2026-11-18T05:00:00Z'))
    await saveDocument('spend/data.json', { data: { ...spend,
      revenue: { ...spend.revenue, endDate: '2026-11-23' } } })
    await saveDocument('subscriptions/data.json', { data: { ...createDefaultSubscriptionsData(),
      bills: [{ ...bill, id: 'tdb-phone', name: 'Phone', amount: 40_800, remarks: '', essential: true,
        nextDue: '2026-11-18', anchorDay: 18 }] } })
    const tdbCredit = { sender: 'TDB', timestamp: '2026-11-15T04:00:00Z',
      message: 'TDB: Tanii 4000000000 dansand 56,000.00 MNT orlogo hiigdej bolomjit uldegdel 56,000.00 bolloo. 11.15.26' }
    const tdbCopies = await Promise.all([ingestIncomingSms(tdbCredit, tdbTime), ingestIncomingSms(tdbCredit, tdbTime)])
    assert.ok(tdbCopies.every(result => result.json.ok))
    assert.equal(tdbCopies.filter(result => result.json.duplicate).length, 1)
    const tdbDebit = { sender: 'TDB', timestamp: '2026-11-18T05:00:00Z',
      message: 'TDB: Tanii 4000000000 dansnaas -40,800.00 MNT zarlaga hiigdej bolomjit uldegdel 25,843.35 bolloo. 11.18.26' }
    const tdbResult = await ingestIncomingSms(tdbDebit, tdbTime)
    assert.equal(tdbResult.json.ok, true)
    assert.equal(tdbResult.json.amount, 40_800)
    assert.equal(tdbResult.json.direction, 'expense')
    assert.equal((await ingestIncomingSms(tdbDebit, tdbTime)).json.duplicate, true)
    const tdbSaved = await loadSpendData()
    assert.equal(tdbSaved.bankTransactions?.length, 2)
    assert.equal(tdbSaved.expenses.length, 1)
    assert.equal(tdbSaved.expenses[0]?.category, 'other')
    assert.equal(tdbSaved.expenses[0]?.billId, undefined)
    assert.equal(tdbSaved.dailyBalances?.[0]?.balance, 25_843.35)
    assert.equal(tdbSaved.archives.length, 0)
    assert.equal((await readSubscriptionsData()).payments.length, 0)
    const refreshed = await ingestIncomingSms({ ...tdbDebit, timestamp: '2026-11-18T05:00:04.123Z' }, tdbTime, 'balance-refresh')
    assert.equal(refreshed.json.duplicate, true)
    assert.equal(refreshed.json.transactionId, tdbResult.json.transactionId)
    assert.deepEqual(await loadSpendData(), tdbSaved)
    const mobile = buildMobileSnapshot({ spend: tdbSaved, now: tdbTime }).spend
    assert.equal(mobile.transactions.length, 2)
    assert.equal(mobile.balanceComparison.currentBalance, 25_843.35)
    assert.equal(mobile.survival.remaining, mobile.balanceComparison.currentBalance)

    await saveDocument('spend/data.json', { data: { ...tdbSaved, expenses: [] } })
    const afterDeletion = await ingestIncomingSms({ ...tdbDebit, timestamp: undefined }, tdbTime, 'balance-refresh')
    assert.equal(afterDeletion.json.expenseId, null)
    assert.equal(afterDeletion.json.duplicate, true)
    assert.equal((await loadSpendData()).expenses.length, 0)

    const payday = nowInTimeZone('Asia/Ulaanbaatar', new Date('2026-11-26T05:00:00Z'))
    const salary = { sender: 'TDB', timestamp: '2026-11-26T05:00:00Z',
      message: 'TDB: Tanii 4000000000 dansand 2,500,000.00 MNT orlogo hiigdej bolomjit uldegdel 2,525,843.35 bolloo. 11.26.26' }
    const salaryDeliveries = await Promise.all([
      ingestIncomingSms(salary, payday),
      ingestIncomingSms({ ...salary, timestamp: '2026-11-26T05:00:01.476Z' }, payday, 'balance-refresh'),
    ])
    assert.ok(salaryDeliveries.every(result => result.json.ok))
    assert.equal(salaryDeliveries.filter(result => result.json.startedCycle).length, 1)
    assert.equal(salaryDeliveries.filter(result => result.json.duplicate).length, 1)
    const rolledOver = await loadSpendData()
    assert.equal(rolledOver.archives.length, 1)
    assert.equal(rolledOver.archives[0]?.revenue.entries[0]?.id, 'cycle')
    assert.equal(rolledOver.bankTransactions?.length, 3)
    const view = buildMobileSnapshot({ spend: rolledOver, now: payday }).spend
    assert.equal(view.survival.cycleStart, '2026-11-26')
    assert.equal(view.survival.endDate, '2026-12-21')
    assert.equal(view.survival.nextPayday, '2026-12-22')
    assert.equal(view.survival.balance, 2_525_843)
    assert.equal(view.trackingEnabled, true)
    const cycleLogs = (await loadActionLogs()).entries.filter(entry =>
      entry.type === 'cycle_started' && entry.cycleId === view.survival.entry?.id)
    assert.equal(cycleLogs.length, 1)
    assert.equal(cycleLogs[0]?.source, 'sms')
    assert.equal(cycleLogs[0]?.detail, '2026.11.26 – 2026.12.21')

    await t.test('salary logs start empty after SMS and protect manual locks in Postgres', async () => {
      assert.deepEqual(await loadSalaryLogs(), { envelope: null, version: null })
      const at = '2026-11-26T05:00:00Z'
      const context = (expected: Awaited<ReturnType<typeof loadSalaryLogs>>['version']) => ({
        operationId: crypto.randomUUID(), expected, updatedAt: at,
      })
      const draft: SalaryLog = { id: crypto.randomUUID(), month: '2026-11', grossUsd: 935,
        incomeRate: { rate: 3587, date: '2026-11-26' }, receipt: null }
      const created = await saveLegacySalaryLogs({ entries: [draft] }, context(null))
      const locked: SalaryLog = { ...draft, receipt: { amountMnt: 2_500_000.25, lockedAt: at } }
      const lockOperation = context(created.version)
      const accepted = await saveLegacySalaryLogs({ entries: [locked] }, lockOperation)
      assert.deepEqual(await saveLegacySalaryLogs({ entries: [locked] }, lockOperation), accepted)
      await assert.rejects(saveLegacySalaryLogs({ entries: [draft] }, context(created.version)), /Another device changed/)
      await assert.rejects(saveLegacySalaryLogs({ entries: [draft] }, context(accepted.version)), /өөрчлөх боломжгүй/)
      const next = { ...draft, id: crypto.randomUUID(), grossUsd: 1040 }
      await saveLegacySalaryLogs({ entries: [locked, next] }, context(accepted.version))
      const snapshot = await salaryLogsSnapshot()
      assert.equal(snapshot?.entries[0]?.estimatedMnt, 2_814_898)
      assert.equal(snapshot?.totals.receivedMnt, 2_500_000.25)
      assert.equal(snapshot?.totals.averageMnt, 2_500_000.25)
      assert.equal(snapshot?.totals.pending, 1)
      const workspace = await salaryLogsSnapshot(true)
      const change = { action: 'edit', operationId: crypto.randomUUID(), expected: workspace?.version,
        entry: { ...next, grossUsd: 1080.55 } }
      const submit = () => handleSalaryMobile(new Request('https://fixture.test/api/kotlin?module=salary-logs',
        { method: 'POST', body: JSON.stringify(change) }))
      assert.equal((await submit()).status, 200)
      assert.equal((await submit()).status, 200)
      const saved = await loadSalaryLogs()
      assert.deepEqual(saved.envelope?.data.entries, [locked, change.entry])
      assert.equal(saved.version?.revision, workspace!.version!.revision + 1)
    })

    const nextDebit = (time: string, balance: string) => ({ sender: 'TDB', timestamp: time,
      message: `TDB: Tanii 4000000000 dansnaas -5,000.00 MNT zarlaga hiigdej bolomjit uldegdel ${balance} bolloo. 11.26.26` })
    const firstDebit = await ingestIncomingSms(nextDebit('2026-11-26T05:01:00Z', '2,520,843.35'), payday)
    assert.ok(firstDebit.json.expenseId)
    assert.equal(firstDebit.json.remaining, 2_520_843.35)
    const trackingOn = await loadSpendData()
    assert.deepEqual(trackingOn.expenses.map(expense => expense.id), [firstDebit.json.expenseId])

    await saveDocument('spend/data.json', { data: { ...trackingOn, settings: { ...trackingOn.settings, trackingEnabled: false } } })
    const pausedDebit = await ingestIncomingSms(nextDebit('2026-11-26T05:02:00Z', '2,515,843.35'), payday)
    assert.equal(pausedDebit.json.skipped, 'tracking_off')
    assert.equal(pausedDebit.json.expenseId, null)
    assert.equal(pausedDebit.json.remaining, 2_515_843.35)
    const paused = await loadSpendData()
    assert.equal(paused.expenses.length, 1)
    assert.equal(paused.bankTransactions?.[0]?.direction, 'expense')

    await saveDocument('spend/data.json', { data: { ...paused, settings: { ...paused.settings, trackingEnabled: true } } })
    const resumedDebit = await ingestIncomingSms(nextDebit('2026-11-26T05:03:00Z', '2,510,843.35'), payday)
    assert.ok(resumedDebit.json.expenseId)
    assert.deepEqual((await loadSpendData()).expenses.map(expense => expense.id), [resumedDebit.json.expenseId, firstDebit.json.expenseId])
    const higher = nextDebit('2026-11-26T05:04:00Z', '2,640,000.75')
    const corrected = await ingestIncomingSms(higher, payday)
    assert.equal(corrected.json.remaining, 2_640_000.75)
    assert.equal(corrected.json.startedCycle, false)
    const latest = await loadSpendData()
    const current = buildMobileSnapshot({ spend: latest, now: payday }).spend
    assert.equal(current.survival.remaining, current.balanceComparison.currentBalance)
    assert.equal(current.survival.dailySurvival, 2_640_000.75 / current.survival.daysLeft)
    assert.equal(current.dailyLimit, Math.floor((2_640_000.75 + 3 * 5_000) / 26))
    assert.equal((await ingestIncomingSms(higher, payday)).json.duplicate, true)
    assert.deepEqual(await loadSpendData(), latest)

    await t.test('backup, concurrent relay, restart, stale saves and rollback use the locked Spend row', async () => {
      const local = nowInTimeZone()
      const raw = applyNewBalance(createDefaultAppData(), {
        now: addDays(local, -2), amount: 3100100, saveThisMonth: false, endDate: format(addDays(local, 30), 'yyyy-MM-dd'),
      })
      raw.settings.smsSender = 'TDB'
      await saveDocument('spend/data.json', { data: { ...raw, legacyFixture: 'preserve' } })
      const original = (await loadDocument('spend/data.json'))!.payload
      const subscriptionsBefore = (await loadDocument('subscriptions/data.json'))!.payload
      const operation = () => crypto.randomUUID().replaceAll('-', '')
      const start = { action: 'start', cycleId: raw.revenue.entries[0]!.id, operationId: operation(),
        tdb: 3100200, opening: 10.57, fee: 100, sender: 'GolomtBank' } as const
      const badPath = 'spend/bank-switch/' + await hash(original) + '/data.json'
      await getSql()`insert into documents (pathname, payload, updated_at) values (${badPath}, '{}'::jsonb, now())`
      await assert.rejects(changeBank(start), /Backup verification failed/)
      assert.deepEqual((await loadDocument('spend/data.json'))!.payload, original)
      await getSql()`delete from documents where pathname = ${badPath}`
      await changeBank(start)
      await changeBank(start)
      const armed = (await loadSpendData()).bankSwitch!
      const copy = (key: string) => loadDocument(`spend/bank-switch/${armed.backups[key]}/data.json`)
      assert.deepEqual((await copy('spend/data.json'))?.payload, original)
      await assert.rejects(saveDocument(badPath, { data: raw }), /immutable/)
      assert.deepEqual((await copy('subscriptions/data.json'))?.payload, subscriptionsBefore)
      const timestamp = new Date().toISOString()
      const date = calendarDateInTimeZone(undefined, new Date(timestamp))
      const tdbDate = date.slice(5).replace('-', '.') + '.' + date.slice(2, 4)
      const out = { sender: 'TDB', timestamp,
        message: `TDB: Tanii 4000000000 dansnaas -3,100,000.00 MNT zarlaga hiigdej bolomjit uldegdel 7,501.45 bolloo. ${tdbDate}` }
      const incoming = { number: 'GolomtBank', timestamp,
        message: `110*****02 has been credited with 3,100,000.00. Date: ${date}. Remarks: Salary Balance: 3,100,010.57,` }
      const recovery = { ...out, bankSwitchId: start.operationId }
      assert.equal((await ingestIncomingSms(out, local)).json.skipped, 'inactive_bank')
      assert.equal((await ingestIncomingSms(incoming, local)).status, 409)
      const correction = { action: 'correct', switchId: start.operationId, cycleId: start.cycleId,
        operationId: operation(), transfer: 3100000, fee: 200, tdbHeld: 7501.45 } as const
      await changeBank(correction)
      await changeBank(correction)
      const corrected = (await loadSpendData()).bankSwitch!
      assert.deepEqual(corrected.backups, armed.backups)
      assert.equal(corrected.startedAt, armed.startedAt)
      assert.equal(corrected.expiresAt, armed.expiresAt)
      assert.equal(corrected.correction?.tdbHeld, 7501.45)
      assert.equal((await ingestIncomingSms({ ...out, bankSwitchId: operation() }, local, 'balance-refresh')).json.skipped, 'inactive_bank')
      assert.equal((await ingestIncomingSms({ ...recovery, bankSwitchCorrectionId: operation() }, local, 'balance-refresh')).json.skipped, 'inactive_bank')
      const results = await Promise.all([incoming, out, incoming, recovery].map(body => ingestIncomingSms(body, local)))
      assert.equal(results.filter(result => result.json.duplicate).length, 2)
      assert.ok(results.every(result => result.json.skipped === 'bank_switch' && !result.json.startedCycle))
      const confirm = { action: 'confirm', switchId: start.operationId, cycleId: start.cycleId,
        operationId: operation(), available: 3100010.57, correctionId: correction.operationId } as const
      await changeBank(confirm)
      await changeBank(confirm)
      const complete = await loadSpendData()
      assert.equal(complete.bankSwitch?.status, 'completed')
      assert.equal(complete.settings.smsSender, 'GolomtBank')
      assert.equal(complete.bankTransactions?.length, 0)
      assert.deepEqual((await loadDocument('subscriptions/data.json'))!.payload, subscriptionsBefore)
      assert.deepEqual((await loadDocument('spend/data.json'))!.payload, { updatedAt: complete.updatedAt, data: {
        ...(original as { data: object }).data, settings: { ...raw.settings, smsSender: 'GolomtBank' },
        updatedAt: complete.updatedAt, bankSwitch: complete.bankSwitch,
      } })
      await saveDocument('spend/data.json', { data: { ...raw, wishes: [], settings: { ...raw.settings, trackingEnabled: false } } })
      assert.deepEqual((await loadSpendData()).bankSwitch, complete.bankSwitch)
      const undo = { ...confirm, action: 'undo', operationId: operation() } as const
      await changeBank(undo)
      await changeBank(undo)
      const restored = await loadSpendData()
      assert.equal(restored.bankSwitch?.status, 'reverted')
      assert.equal(restored.settings.smsSender, 'TDB')
      assert.equal(restored.settings.trackingEnabled, false)
      assert.equal((await ingestIncomingSms(recovery, local, 'balance-refresh')).json.skipped, 'inactive_bank')
      assert.deepEqual(restored.revenue.entries, raw.revenue.entries)
      await assert.rejects(changeBank(confirm))
      assert.deepEqual((await copy('spend/data.json'))?.payload, original)

      // A replacement switch can start after both original phone messages.
      // Only an explicit correction and a bound inbox request may recover them.
      const replacement = { ...start, switchId: start.operationId, operationId: operation() }
      await changeBank(replacement)
      const earlier = new Date(Date.now() - 20 * 60_000)
      const day = calendarDateInTimeZone(undefined, earlier)
      const review = { ...correction, operationId: operation(), switchId: replacement.operationId,
        receiptMinute: format(nowInTimeZone(undefined, earlier), "yyyy-MM-dd'T'HH:mm") }
      const receipts = [
        { ...incoming, message: incoming.message.replace(date, day) },
        { ...out, message: out.message.replace(tdbDate, day.slice(5).replace('-', '.') + '.' + day.slice(2, 4)) },
      ].map(body => ({ ...body, timestamp: earlier.toISOString(), bankSwitchId: replacement.operationId }))
      for (const receipt of receipts)
        assert.equal((await ingestIncomingSms(receipt, local, 'balance-refresh')).json.skipped, 'inactive_bank')
      await changeBank(review)
      const reviewed = await loadSpendData()
      for (const receipt of receipts) {
        assert.equal((await ingestIncomingSms(receipt, local, 'relay')).json.skipped, 'inactive_bank')
        const payload = { ...receipt, bankSwitchCorrectionId: review.operationId }
        assert.equal((await ingestIncomingSms(payload, local, 'balance-refresh')).json.skipped, 'bank_switch')
        assert.equal((await ingestIncomingSms(payload, local, 'balance-refresh')).json.duplicate, true)
      }
      await changeBank({ ...confirm, switchId: replacement.operationId, correctionId: review.operationId, operationId: operation() })
      const recovered = await loadSpendData()
      assert.equal(recovered.bankSwitch?.status, 'completed')
      assert.deepEqual(recovered.bankSwitch?.backups, reviewed.bankSwitch?.backups)
      assert.deepEqual(recovered.bankTransactions, reviewed.bankTransactions)
      assert.deepEqual(buildMobileSnapshot({ spend: recovered, now: local }).spend.survival,
        buildMobileSnapshot({ spend: reviewed, now: local }).spend.survival)
    })
  } finally {
    if (connected) {
      await getDb().$client.end({ timeout: 1 })
      await getSql().end({ timeout: 1 })
      await pg.stop()
    }
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
})
