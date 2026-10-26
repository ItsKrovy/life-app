import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { getDb, getSql } from '@/lib/db/client'
import { nowInTimeZone } from '@/lib/timezone'
import { ingestBankSms } from './sms-ingest'
import { loadSpendData, saveDailyBankBalance } from './spend-blob'
import { buildMobileSnapshot } from './mobile-snapshot'

test('SMS ingestion and the morning snapshot persist atomically through real Postgres, without Pusher', async () => {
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
