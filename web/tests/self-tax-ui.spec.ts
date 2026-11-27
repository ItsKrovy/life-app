import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { toCrossJSON } from 'seroval'
import { createDefaultAppData } from '../src/modules/spend/types'
import { createDefaultSettings } from '../src/modules/savings/lib/defaults'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('old pots and transfer receipts cannot restore self-tax prompts or accrue tax on new expenses', async ({ page, context }) => {
  await context.addCookies([{ name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true }])
  const spend = createDefaultAppData()
  spend.selfTax = { accrued: 277_996, rate: 15 }
  spend.revenue = { ...spend.revenue, selfTaxDue: 277_996, setupMode: 'balance',
    entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-23', createdAt: '2026-10-23T00:00:00Z' }],
    spendFrom: '2026-10-23', endDate: '2026-11-23' }
  const savings = { ...createDefaultSettings(), reminderStartMonth: '2026-10',
    depositHistory: [{ id: 'old-transfer', sourceId: 'reminder:transfer:2026-10-22',
      reminderKind: 'transfer' as const, amount: 5000, date: '2026-10-23',
      selfTaxTransfer: { cycleEntryId: 'cycle', accrued: 277_996 } }] }
  await context.addInitScript(({ spend, savings }) => {
    if (!localStorage.getItem('life:spend-v1')) localStorage.setItem('life:spend-v1', JSON.stringify(spend))
    if (!localStorage.getItem('mnt-planner-v1')) localStorage.setItem('mnt-planner-v1', JSON.stringify(savings))
  }, { spend, savings })
  await context.route('**/_serverFn/**', async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split('/').pop()!, 'base64url').toString()
    const service = { configured: false, connected: false }
    let result: unknown
    if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
    else if (name.includes('getBlobStatus')) result = service
    else if (name.includes('/subscriptions/lib/fx.functions')) result = { retrievedAt: new Date().toISOString(), rates: [], dailyChanges: [], incomeRate: null }
    else { await route.continue(); return }
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-10-23T06:00:00Z') })
  await page.goto('/spend')
  await page.getByRole('button', { name: 'Зарлага нэмэх', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Үнийн дүн (MNT)', { exact: true }).fill('10000')
  await dialog.getByLabel('Анхааруулга (зөвчлөх боломжгүй)', { exact: true }).fill('Coffee')
  await expect(dialog).not.toContainText(/punishment|self-tax/i)
  await dialog.getByRole('button', { name: 'Зарлага нэмэх', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  for (const path of ['/spend/transactions', '/spend/settings', '/savings', '/spend']) {
    await page.goto(path)
    await expect(page.locator('.self-tax-card')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Санхүүжилтийн сануулга' })).toHaveCount(0)
    await expect(page.getByText(/as punishment|monthly self-tax|self-tax accrued/i)).toHaveCount(0)
  }
  await page.goto('/spend/transactions')
  await expect(page.locator('.expense-item')).toHaveCount(1)
  await page.locator('.expense-item').getByRole('button', { name: 'Дэлгэрэнгүй арга хэмжээ: Coffee', exact: true }).click()
  await page.getByRole('button', { name: 'Устгах', exact: true }).click()
  const deletion = page.getByRole('dialog')
  await expect(deletion).not.toContainText(/self-tax|pot|reverse/i)
  await deletion.getByRole('button', { name: 'Цуцлах', exact: true }).click()
  await page.reload()
  await expect(page.locator('.expense-item')).toHaveCount(1)
  const state = await page.evaluate(() => ({
    spend: JSON.parse(localStorage.getItem('life:spend-v1')!),
    savings: JSON.parse(localStorage.getItem('mnt-planner-v1')!),
  }))
  expect(state.spend.selfTax).toEqual({ accrued: 0, rate: 0 })
  expect(state.spend.revenue.selfTaxDue).toBeUndefined()
  expect(state.spend.expenses[0].taxedAmount).toBeUndefined()
  expect(state.savings.balance).toBe(savings.balance)
  expect(state.savings.depositHistory).toHaveLength(1)
  expect(errors).toEqual([])
})
