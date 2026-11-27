import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON, toCrossJSON } from 'seroval'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { applySms } from '../src/modules/spend/lib/sms'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('category settings persist, survive remote refreshes, match SMS, and let an expense move categories', async ({ page, context }) => {
  await context.addCookies([{ name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true }])
  let cloud = normalizeAppData({ ...createDefaultAppData(), updatedAt: '2026-11-07T04:00:00Z',
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-11-01', endDate: '2026-11-30',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' }] } })
  const writes: string[] = []
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    if (!name.includes('/lib/blob.functions')) { await route.continue(); return }
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: AppData } } : null
    let result: unknown
    if (name.includes('getStorageStatus')) {
      const service = { configured: true, connected: true }
      result = { blob: service, supabase: service, coordinator: service }
    } else if (name.includes('getBlobStatus')) result = { configured: true, connected: true }
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = { ok: true,
      envelope: request?.data.pathname === 'spend/data.json' ? { updatedAt: cloud.updatedAt, data: cloud } : null }
    else if (name.includes('saveJsonBlob')) {
      writes.push(request?.data.pathname ?? '')
      if (request?.data.pathname === 'spend/data.json') cloud = normalizeAppData(request.data.value)
      result = { ok: true, updatedAt: request?.data.value?.updatedAt, value: request?.data.value }
    } else { await route.continue(); return }
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-11-07T04:00:00Z') })
  await page.goto('/spend/settings')
  const settings = page.locator('.category-settings')
  await expect(settings.getByRole('heading', { name: 'Зарлагын ангиллууд' })).toBeVisible()
  await page.clock.runFor(1000)
  expect(writes).toEqual([])

  await settings.getByRole('button', { name: 'Ангилал нэмэх', exact: true }).click()
  await settings.getByLabel('Ангиллын нэр').fill('Groceries')
  await settings.getByLabel('Дүрс', { exact: true }).fill('🥬')
  await settings.getByLabel('SMS-ийн тохирох гүйлгээний утга').fill('NOMIN\nEMART')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px overflow`).toBe(true)
  }
  await settings.getByRole('button', { name: 'Ангиллыг хадгалах', exact: true }).click()
  await expect(settings.getByRole('status')).toContainText('Ангиллыг хадгаллаа')
  await page.clock.runFor(1500)
  await expect.poll(() => cloud.settings.categories?.find(category => category.label === 'Groceries')?.smsRemarks).toEqual(['nomin', 'emart'])
  const categoryId = cloud.settings.categories!.find(category => category.label === 'Groceries')!.id

  await settings.getByRole('button', { name: 'Засах Groceries', exact: true }).click()
  await settings.getByLabel('Ангиллын нэр').fill('Supermarket')
  cloud = normalizeAppData({ ...cloud, updatedAt: '2026-11-07T04:01:00Z', settings: { ...cloud.settings, currency: 'USD' } })
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(settings.getByLabel('Ангиллын нэр')).toHaveValue('Supermarket')
  await settings.getByRole('button', { name: 'Ангиллыг хадгалах', exact: true }).click()
  await page.clock.runFor(1500)
  await expect.poll(() => cloud.settings.categories?.find(category => category.id === categoryId)?.label).toBe('Supermarket')
  expect(cloud.settings.currency).toBe('USD')

  cloud = applySms(cloud, '110*****02 has been debited with 10000.25. Date: 2026-11-07. Remarks: POS NOMIN 001 Balance: 989999.75,', new Date('2026-11-07T04:02:00Z')).data
  expect(cloud.expenses[0]?.category).toBe(categoryId)
  await page.goto('/spend/transactions')
  const list = page.locator('.expense-list-wrap').first()
  await expect(list.getByText('POS NOMIN 001', { exact: true })).toBeVisible()
  await expect(list.getByRole('combobox', { name: 'Гүйлгээний ангилал' }).getByRole('option', { name: 'Supermarket', exact: true })).toHaveCount(1)
  await list.getByRole('combobox', { name: 'Гүйлгээний ангилал' }).selectOption(categoryId)
  await expect(list.locator('.expense-sub')).toContainText('Supermarket')
  await list.getByRole('button', { name: 'Дэлгэрэнгүй арга хэмжээ: POS NOMIN 001', exact: true }).click()
  await list.getByRole('button', { name: 'Засах', exact: true }).click()
  await page.getByRole('button', { name: '🍔 Хоол, ундаа', exact: true }).click()
  await page.getByRole('button', { name: 'Өөрчлөлт хадгалах', exact: true }).click()
  await page.clock.runFor(1500)
  await expect.poll(() => cloud.expenses[0]?.category).toBe('food')
  expect(cloud.bankTransactions?.[0]?.note).toBe('POS NOMIN 001')

  await page.goto('/spend/settings')
  await expect(settings.getByRole('button', { name: 'Засах Supermarket', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await settings.screenshot({ path: '/tmp/life-expense-categories-mobile.png' })
  const count = writes.length
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await page.clock.runFor(1500)
  expect(writes.length).toBe(count)
  expect(errors).toEqual([])
})
