import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON } from 'seroval'
import { serverResult } from './fixtures/server-result'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { applySms } from '../src/modules/spend/lib/sms'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('bank balance syncs without a write and deleting spending preserves the receipt', async ({ page, context }) => {
  await context.addCookies([{
    name: 'life_session', value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true,
  }])
  const defaults = createDefaultAppData()
  let cloud = normalizeAppData({
    ...defaults, updatedAt: '2026-10-26T04:00:00Z',
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-10-24', endDate: '2026-11-22',
      entries: [{ id: 'live', amount: 2_000_000, receivedOn: '2026-10-24', createdAt: '2026-10-24T00:00:00Z' }] },
    expenses: [{ id: 'today', amount: 475_000, category: 'food', note: '', date: '2026-10-26', createdAt: '2026-10-26T00:00:00Z' }],
    archives: [{ id: 'past', archivedAt: '2026-10-24T00:00:00Z', budget: defaults.budget, loans: [], selfTax: defaults.selfTax,
      revenue: { payday: 22, spendFrom: '2026-09-22', endDate: '2026-10-23',
        entries: [{ id: 'past', amount: 2_000_000, receivedOn: '2026-09-22', createdAt: '2026-09-22T00:00:00Z' }] },
      expenses: [
        { id: 'before', amount: 100_000, category: 'food', note: '', date: '2026-09-24', createdAt: '2026-09-24T00:00:00Z' },
        { id: 'on-date', amount: 175_000, category: 'food', note: '', date: '2026-09-26', createdAt: '2026-09-26T00:00:00Z' },
      ],
    }],
  })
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
    await route.fulfill({ status: 200,
      headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: serverResult(result),
    })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-10-26T04:00:00Z') })
  await page.goto('/spend')
  const budget = page.getByRole('region', { name: 'Цувралын төсөв үлдсэн', exact: true })
  await expect(budget).toContainText('Банкийн үлдэгдэл одоогоор мэдэгдээгүй байна.')
  await expect(budget.locator('.v2-balance-value')).toHaveText('₮1,525,000')
  const card = page.getByRole('region', { name: 'Өмнөх үлдэгдлийн харьцуулалт' })
  await expect(card).toContainText('1,725,000')
  await expect(card).toContainText('2026.09.26')
  await expect(card).toContainText('1,525,000')
  await expect(card).toContainText('3 хоног')
  const cycle = card.getByRole('button', { name: 'Өнгөрсөн өдрийн сүүлийн цикл', exact: true })
  await cycle.focus()
  await cycle.press('Enter')
  await expect(cycle).toHaveAttribute('aria-pressed', 'true')
  await expect(card).toContainText('Дугуйны өдөр 3')
  await expect(card).toContainText('2026.09.24')
  await expect(card).toContainText('1,900,000')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await card.getByRole('button', { name: 'Өнгөрсөн сарын ижил өдөр', exact: true }).click()
  await card.screenshot({ path: '/tmp/life-balance-comparison-mobile.png' })
  cloud = { ...cloud, updatedAt: '2026-10-26T04:01:00Z',
    revenue: { ...cloud.revenue, entries: cloud.revenue.entries.map(entry => ({ ...entry, amount: 2_100_000 })) } }
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(card).toContainText('1,625,000')
  await expect(card).toContainText('2 хоног')
  await page.clock.runFor(1500)
  expect(writes).toEqual([])

  const receivedAt = new Date('2026-11-18T05:00:00Z')
  await page.clock.setSystemTime(new Date('2026-11-19T04:00:00Z'))
  const receipt = 'TDB: Tanii 4000000000 dansnaas -40,800.00 MNT zarlaga hiigdej bolomjit uldegdel 25,843.35 bolloo. 11.18.26'
  const synced = applySms(cloud, receipt, receivedAt).data
  cloud = { ...synced, revenue: { ...synced.revenue, paydayKeep: 51_431 }, updatedAt: receivedAt.toISOString() }
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  const hero = page.getByRole('region', { name: 'Хамгийн сүүлд мэдээлсэн банкны үлдэгдэл' })
  await expect(hero.locator('.v2-balance-value')).toHaveText('₮25,843.35')
  await expect(hero.locator('time')).toHaveText('2026.11.18')
  const daily = page.locator('.overview-metric').filter({ hasText: 'Өнөөдрийн хязгаар' })
  await expect(daily.locator('strong')).toHaveText('₮0')
  await daily.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(daily).toBeFocused()
  await expect(daily.getByRole('tooltip')).toContainText('Банкны SMS · ₮25,843.35 · Цалин хүртэл нөөцлөх −₮51,431')
  await expect(hero.locator('.v2-progress-track > div')).toHaveAttribute('style', /width: 100%/)
  await expect(hero).toContainText('Төсвийн үлдэгдэл -₮25,587.65')
  await expect(card).not.toContainText('25,843.35')
  const slider = page.locator('.foresee-slider').getByRole('slider')
  await slider.press('ArrowRight')
  const forecast = page.getByRole('region', { name: 'Цувралын төсөвт үлдсэн төлөвлөгөө' })
  await expect(forecast.locator('.v2-balance-value')).toHaveText('-₮25,588')
  await expect(page.locator('.overview-metric').getByText('Өдрийн хязгаар', { exact: true })).toBeVisible()
  await slider.press('Home')
  await expect(daily.locator('.v2-overview-label')).toHaveText('Өнөөдрийн хязгаар')
  await expect(hero.locator('.v2-balance-value')).toHaveText('₮25,843.35')
  for (const [theme, label] of [['light', 'Гэрэлтэй горимд шилжих'], ['dark', 'Бараан горимд шилжих']]) {
    await page.getByRole('button', { name: label }).click()
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await page.setViewportSize({ width: 320, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await hero.screenshot({ path: `/tmp/life-reported-bank-balance-${theme}.png` })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  expect(writes).toEqual([])

  await page.getByRole('navigation', { name: 'Зарлага' }).getByRole('link', { name: 'Гүйлгээ' }).click()
  const expense = page.locator('.expense-item').filter({ hasText: '25,843.35' })
  const actions = expense.getByRole('button', { name: 'Дэлгэрэнгүй арга хэмжээ: Бусад' })
  await actions.click()
  await expense.getByRole('button', { name: 'Устгах' }).click()
  const dialog = page.getByRole('dialog', { name: 'Зардлыг устгах уу?' })
  await expect(dialog).toBeInViewport()
  await dialog.getByRole('button', { name: 'Цуцлах' }).click()
  await expect(actions).toBeFocused()
  await actions.click()
  await expense.getByRole('button', { name: 'Устгах' }).click()
  await dialog.getByRole('button', { name: 'Устгах' }).click()
  await expect(dialog).toBeHidden()
  await expect(expense).toHaveCount(1)
  await expect(expense).toContainText('Банкны төлбөр · нийт зарлагад ороогүй')
  await expense.getByRole('button', { name: /Дэлгэрэнгүй арга хэмжээ/ }).click()
  await expect(expense.getByRole('button', { name: 'Устгах' })).toHaveCount(0)
  await expect(expense.getByRole('button', { name: 'Буцаалттай холбох…' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Банкны хүлээн' }).click()
  await expect(expense).toContainText('Банкны төлбөр')
  await expect(expense.getByRole('button', { name: /Дэлгэрэнгүй арга хэмжээ/ })).toHaveCount(0)
  await page.clock.runFor(1500)
  await expect.poll(() => cloud.expenses.map(row => row.id)).toEqual(['today'])
  expect(cloud.bankTransactions?.map(row => row.balance)).toEqual([25_843.35])
  expect(errors).toEqual([])
})
