import { createHash } from 'node:crypto'
import { expect, test, type BrowserContext } from '@playwright/test'
import { fromJSON } from 'seroval'
import { serverResult } from './fixtures/server-result'
import { createDefaultAppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

async function mockSpendDocument(context: BrowserContext, cloud: { updatedAt: string }) {
  let writes = 0
  await context.addCookies([{ name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true }])
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    if (!name.includes('/lib/blob.functions')) { await route.continue(); return }
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string } } : null
    let result: unknown
    const service = { configured: true, connected: true }
    if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
    else if (name.includes('getBlobStatus')) result = service
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = { ok: true,
      envelope: request?.data.pathname === 'spend/data.json' ? { updatedAt: cloud.updatedAt, data: cloud } : null }
    else if (name.includes('saveJsonBlob')) { writes++; result = { ok: true } }
    else { await route.continue(); return }
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: serverResult(result) })
  })
  return () => writes
}

test('marked savings and loan debits lower the daily limit without starting recovery', async ({ page, context }) => {
  const now = new Date('2026-11-24T04:00:00Z')
  const cloud = {
    ...createDefaultAppData(), updatedAt: now.toISOString(),
    budget: { dailyLimit: 100_000, updatedAt: '2026-11-22T00:00:00Z' },
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-11-22', endDate: '2026-12-22',
      entries: [{ id: 'cycle', amount: 3_000_000, receivedOn: '2026-11-22', createdAt: '2026-11-22T00:00:00Z' }] },
    expenses: [
      { id: 'shop', amount: 100_000, category: 'food', note: '', date: '2026-11-23', createdAt: '2026-11-23T01:00:00Z' },
      ...['savings', 'loan'].map(kind => ({
        id: kind, kind, amount: 500_000, category: kind === 'loan' ? 'bills' : 'savings',
        date: '2026-11-24', createdAt: '2026-11-24T01:00:00Z', note: '',
        financeAllocation: { kind, targetId: kind, operationId: kind, countedCashAmount: 500_000 },
      })),
    ],
  }
  const writes = await mockSpendDocument(context, cloud)
  await page.clock.install({ time: now })
  await page.goto('/spend')
  const daily = page.locator('.overview-metric').filter({ hasText: 'Өнөөдрийн хязгаар' })
  await expect(daily.locator('strong')).toHaveText('₮66,666')
  await daily.hover()
  await expect(daily.getByRole('tooltip')).toContainText('₮2,000,000 ÷ 30 хоног')
  await expect(daily.getByRole('tooltip')).toContainText('₮1,900,000 ÷ 28 хоног')
  await expect(page.getByRole('progressbar', { name: 'Төсвийн ашиглалт' })).toHaveAttribute('aria-valuenow', '37')
  await expect(page.locator('.pace-banner-title')).toContainText('Өдрийн дундаж зарлага: ₮33,333')
  await expect(page.locator('.pace-banner-sub')).toContainText('₮66,666')
  expect(writes()).toBe(0)
})

test('cash-limited recovery and Foresee hold future daily allowances out of leftover', async ({ page, context }) => {
  const now = new Date('2026-11-13T04:00:00Z')
  const cloud = {
    ...createDefaultAppData(), updatedAt: now.toISOString(),
    // Match the 11-day cash-limited unit fixture. Payday starts the next cycle.
    revenue: { payday: 24, setupMode: 'balance', spendFrom: '2026-10-23', endDate: '2026-11-24',
      entries: [{ id: 'cycle', amount: 2_157_008, receivedOn: '2026-10-23', createdAt: '2026-10-23T00:00:00Z' }] },
    expenses: [
      { id: 'spend', amount: 1_788_865, category: 'food', note: '', date: '2026-10-23', createdAt: '2026-10-23T01:00:00Z' },
      { id: 'bet', amount: 304_143, category: 'other', note: '', date: '2026-10-23', createdAt: '2026-10-23T02:00:00Z',
        bet: { odds: 2, status: 'won', updatedAt: '2026-10-23T02:00:00Z' } },
    ],
  }
  const writes = await mockSpendDocument(context, cloud)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: now })
  await page.goto('/spend')
  await expect(page.locator('.pace-banner-title')).toContainText('10 хоног')
  await expect(page.locator('.pace-banner-sub')).toContainText('₮610,065 дутуу')
  const savedWrites = writes()
  const slider = page.locator('.foresee-slider').getByRole('slider')
  await slider.focus()
  await slider.press('Home')
  for (let day = 2; day <= 11; day++) {
    await slider.press('ArrowRight')
    await expect(page.locator('.v2-balance-value')).toHaveText('₮64,000')
    const forecast = page.locator('.foresee-mode-banner')
    await expect(forecast).toContainText('Урьдчилан таамаглах режим нээгдсэн')
    const spending = page.locator('.v2-daily-card').filter({ hasText: 'тэмдэглэгдсэн төлбөрүүдийн дараа зарцуулах боломжтой' })
    await expect(spending.locator('strong')).toHaveText(day === 11 ? '₮64,000' : '₮0')
    const status = page.locator('.v2-status-pill')
    await expect(status).toHaveText(day === 11 ? 'Хязгаарлалтын дотор' : 'Бэлэн мөнгөний дутагдал')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await slider.press('Home')
  await expect(page.locator('.pace-banner-title')).toContainText('10 хоног')
  await page.clock.runFor(1500)
  expect(writes()).toBe(savedWrites)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: '/tmp/life-recovery-forecast-mobile.png', fullPage: true })
  expect(errors).toEqual([])
})
