import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON } from 'seroval'
import { serverResult } from './fixtures/server-result'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { applyNewBalance } from '../src/modules/spend/lib/archive'
import { applySms } from '../src/modules/spend/lib/sms'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('transactions show both directions once, filter income, refresh from document events, and use recorded lookback', async ({ page, context }) => {
  await context.addCookies([{ name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true }])
  let cloud = applyNewBalance(createDefaultAppData(), { amount: 100_000, endDate: '2026-11-21',
    saveThisMonth: false, now: new Date('2026-10-22T12:00:00Z') })
  const receive = (date: string, direction: 'credited' | 'debited', amount: number, balance: number, note: string) => {
    cloud = applySms(cloud, `110*****02 has been ${direction} with ${amount.toFixed(2)}. Date: ${date}. Remarks: ${note} Balance: ${balance.toFixed(2)},`, new Date(`${date}T12:00:00Z`)).data
  }
  receive('2026-10-26', 'credited', 10_000, 110_000.57, 'CASH BACK')
  receive('2026-10-26', 'debited', 2_000, 108_000.57, 'GROCERIES')
  receive('2026-11-22', 'credited', 200_000, 308_000.57, 'GOOGLE PAYROLL')
  receive('2026-11-26', 'debited', 2_000, 306_000.57, 'COFFEE')
  cloud = normalizeAppData({ ...cloud, updatedAt: '2026-11-26T04:00:00Z' })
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
      result = { ok: true, updatedAt: request?.data.value?.updatedAt, value: request?.data.value }
    } else { await route.continue(); return }
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: serverResult(result) })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-11-26T04:00:00Z') })
  await page.goto('/spend')
  const card = page.getByRole('region', { name: 'Өмнөх үлдэгдлийн харьцуулалт' })
  await expect(card).toContainText('хамгийн сүүлд оруулсан банкны дансны үлдэгдэл')
  await expect(card).toContainText('108,000')
  await expect(card).toContainText('₮198,000 илүү сүүлийн тайланд')
  await expect(card).not.toContainText('306,000')
  await expect(page.getByRole('region', { name: 'Хамгийн сүүлд мэдээлсэн банкны үлдэгдэл' }).locator('.v2-balance-value')).toHaveText('₮306,000.57')
  await expect(card).not.toContainText('тооцоолсон spending balance')
  await page.getByRole('navigation', { name: 'Зарлага', exact: true }).getByRole('link', { name: 'Гүйлгээ', exact: true }).click()
  await expect(page).toHaveURL(/\/spend\/transactions$/)
  await expect(page.getByRole('heading', { name: 'Гүйлгээ', exact: true, level: 1 })).toBeVisible()
  const list = page.locator('.expense-list').first()
  await expect(list.locator('.expense-item')).toHaveCount(4)
  await expect(list.locator('.expense-item').filter({ hasText: 'COFFEE' })).toHaveCount(1)
  await expect(list).toContainText('Тухай үеийн үлдэгдэл')
  await expect(list.locator('.expense-item').filter({ hasText: 'CASH BACK' })).toHaveCount(1)
  await page.getByLabel('Гүйлгээний ангилал').first().selectOption('income')
  await expect(list.locator('.expense-item')).toHaveCount(2)
  await expect(list).toContainText('GOOGLE PAYROLL')
  await expect(list).not.toContainText('GROCERIES')
  await expect(list.getByRole('button', { name: 'Устгах', exact: true })).toHaveCount(0)
  await page.getByLabel('Гүйлгээний ангилал').first().selectOption('outgoing')
  await expect(list.locator('.expense-item')).toHaveCount(2)
  await page.getByLabel('Гүйлгээний ангилал').first().selectOption('all')
  await page.getByRole('tab', { name: 'Банкны хүлээн' }).click()
  await expect(list.locator('.expense-item')).toHaveCount(4)
  await expect(list).toContainText('COFFEE')
  await page.getByRole('tab', { name: 'Гүйлгээ', exact: true }).click()
  receive('2026-11-26', 'credited', 5_000, 311_000.57, 'RETURNED MONEY')
  cloud = normalizeAppData({ ...cloud, updatedAt: '2026-11-26T04:01:00Z' })
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(list.locator('.expense-item')).toHaveCount(5)
  await expect(list).toContainText('RETURNED MONEY')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    const overflow = await page.evaluate(() => [...document.querySelectorAll('*')]
      .filter(node => node.getBoundingClientRect().right > window.innerWidth + 1)
      .map(node => `${node.tagName}.${node.className}`).slice(-10))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: ${overflow.join(', ')}`).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: '/tmp/life-transactions-mobile.png', fullPage: true })
  await page.clock.runFor(1500)
  expect(writes).toEqual([])
  expect(errors).toEqual([])
  // The old URL remains usable for saved bookmarks.
  await page.goto('/spend/expenses')
  await expect(page.getByRole('heading', { name: 'Гүйлгээ', exact: true, level: 1 })).toBeVisible()
})
