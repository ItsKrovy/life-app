import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON } from 'seroval'
import { serverResult } from './fixtures/server-result'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { applyBankRefund, type BankRefundChange } from '../src/modules/spend/lib/bank-refund'
import { createDefaultAppData, type BankTransaction } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar', hasTouch: true })

test('a bank-only reversal can be paired from the credit and unpaired from the debit, even after a lost reply', async ({ page, context }) => {
  const now = new Date('2026-10-26T05:00:00Z')
  const receipt = (id: string, direction: BankTransaction['direction'], note: string, minute: number, balance: number): BankTransaction => ({
    id, direction, note, amount: 120.45, balance, date: '2026-10-26',
    occurredAt: new Date(now.getTime() + minute * 60_000).toISOString(), recordedAt: now.toISOString(),
  })
  const debit = receipt('payment', 'expense', 'Card check', 1, 879.55)
  const credit = receipt('return', 'income', 'Reversal', 2, 1000)
  const other = receipt('purchase', 'expense', 'Other shop', 0, 1000)
  let cloud = normalizeAppData({
    ...createDefaultAppData(), updatedAt: now.toISOString(),
    bankTransactions: [credit, debit, other],
    expenses: [{ id: 'recorded', smsKey: other.id, amount: other.amount, date: other.date,
      category: 'other', note: other.note, createdAt: other.occurredAt }],
  })
  const receipts = structuredClone(cloud.bankTransactions)
  const attempts: BankRefundChange[] = []
  const writes: string[] = []
  await context.addCookies([{
    name: 'life_session', value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true,
  }])
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    if (!name.includes('/lib/blob.functions') && !name.includes('submitBankRefund')) return route.continue()
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string } & BankRefundChange } : null
    const service = { configured: true, connected: true }
    let result: unknown
    if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
    else if (name.includes('getBlobStatus')) result = service
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = { ok: true,
      envelope: request?.data.pathname === 'spend/data.json' ? { updatedAt: cloud.updatedAt, data: cloud } : null }
    else if (name.includes('submitBankRefund')) {
      const command = request!.data
      if (!attempts.some(previous => previous.operationId === command.operationId)) {
        const updatedAt = new Date(Date.parse(cloud.updatedAt) + 1000).toISOString()
        cloud = { ...applyBankRefund(cloud, command, updatedAt), updatedAt }
      }
      attempts.push(command)
      result = attempts.length === 1 ? { ok: false, status: 503, error: 'Дахин шалгана уу.' } : { ok: true }
    } else if (name.includes('saveJsonBlob')) {
      writes.push(request?.data.pathname ?? '')
      result = { ok: false }
    } else return route.continue()
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: serverResult(result) })
  })

  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (/hydration failed|didn't match/i.test(message.text())) errors.push(message.text()) })
  await page.clock.install({ time: now })
  await page.goto('/spend/transactions')
  const list = page.locator('.expense-list').first()
  const dialog = page.getByRole('dialog')
  const row = (name: string) => list.locator('li').filter({ has: page.getByRole('button', { name: 'Дэлгэрэнгүй арга хэмжээ: ' + name, exact: true }) })
  const reversal = row(credit.note)
  const payment = row(debit.note)
  await expect(list.locator('li')).toHaveCount(3)
  await expect(payment).toContainText('нийт зарлагад ороогүй')
  await reversal.getByRole('button').press('Enter')
  await reversal.getByRole('button', { name: 'Буцаалттай холбох…' }).press('Enter')
  await expect(dialog.getByRole('radio')).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: 'Холбох', exact: true })).toBeDisabled()
  await expect(dialog).toContainText('₮120.45')
  await page.keyboard.press('Escape')
  await expect(reversal.getByRole('button')).toBeFocused()
  await page.getByRole('button', { name: 'Гэрэлтэй горимд шилжих' }).click()
  await page.setViewportSize({ width: 320, height: 740 })
  await reversal.getByRole('button').tap()
  await reversal.getByRole('button', { name: 'Буцаалттай холбох…' }).tap()
  await dialog.getByText(debit.note, { exact: true }).tap()
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  await dialog.getByRole('button', { name: 'Холбох', exact: true }).tap()
  await expect(dialog.getByRole('alert')).toContainText('Дахин шалгана уу.')
  await dialog.getByRole('button', { name: 'Дахин шалгах' }).tap()
  await expect(dialog).toBeHidden()
  expect(attempts[0]).toEqual({ operationId: expect.stringMatching(/^[a-f0-9]{32}$/), linked: true, debitId: debit.id, creditId: credit.id })
  expect(attempts[1]).toEqual(attempts[0])
  await expect(reversal).toContainText('Анхны төлбөр · Card check')
  await expect(payment).toContainText('Буцаалт · Reversal')
  await expect(payment.locator('.refund-badge')).toHaveText('Буцаасан')
  const search = page.getByRole('searchbox', { name: 'Хайлтын гүйлгээ' })
  await search.fill(debit.note)
  await expect(list.locator('li')).toHaveCount(2)
  await search.clear()
  await reversal.getByRole('button').tap()
  await expect(reversal.getByRole('switch')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(list.locator('li')).toHaveCount(3)
  await payment.getByRole('button').tap()
  await payment.getByRole('button', { name: 'Буцаалтын холбоосыг салгах…' }).tap()
  await expect(dialog).toContainText(credit.note)
  await dialog.getByRole('button', { name: 'Холбоосыг салгах' }).tap()
  await expect(dialog).toBeHidden()
  await expect(payment.locator('.refund-badge')).toHaveCount(0)
  expect(attempts[2]).toMatchObject({ linked: false, debitId: debit.id, creditId: credit.id, expectedLinkedAt: '2026-10-26T05:00:01.000Z' })
  expect(cloud.bankRefundLinks).toHaveLength(0)

  const tracked = row(other.note)
  await tracked.getByRole('button').tap()
  await tracked.getByRole('button', { name: 'Буцаалттай холбох…' }).tap()
  await dialog.getByRole('radio', { name: /Reversal/ }).check()
  await dialog.getByRole('button', { name: 'Холбох', exact: true }).tap()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.header-stat').filter({ hasText: 'Цэвэр зардал' }).locator('strong')).toHaveText('₮0')
  await tracked.getByRole('button').tap()
  await expect(tracked.locator('.expense-action-menu button')).toHaveCount(1)
  await page.keyboard.press('Escape')
  expect(cloud.expenses[0].refundedAt).toBeTruthy()
  expect(cloud.expenses[0].refundAmount).toBeUndefined()
  expect(cloud.bankTransactions).toEqual(receipts)
  expect(cloud.expenses).toHaveLength(1)

  await page.goto('/')
  const recent = page.locator('.recent .list-row').filter({ hasText: credit.note })
  await expect(recent).toContainText('Буцаалт')
  await recent.tap()
  await expect(dialog).toContainText('Анхны төлбөр')
  await expect(dialog).toContainText(other.note)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})
