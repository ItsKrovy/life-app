import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON, toCrossJSON } from 'seroval'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'
import { addExpense } from '../src/modules/spend/lib/apply-expense'
import { setExpenseRefunded } from '../src/modules/spend/lib/refund-expense'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('refund toggle persists, undoes with keyboard, and refreshes remotely without echoing', async ({ page, context }) => {
  const now = new Date('2026-10-24T04:00:00Z')
  let cloud = addExpense({
    ...createDefaultAppData(), updatedAt: now.toISOString(),
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-10-01', endDate: '2026-10-31',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-01', createdAt: '2026-10-01T00:00:00Z' }] },
  }, { id: 'game', amount: 100_000, category: 'entertainment', note: 'Game', date: '2026-10-24' }, now).data
  const writes: AppData[] = []
  await context.addCookies([{
    name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true,
  }])
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    if (!name.includes('/lib/blob.functions')) { await route.continue(); return }
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as { data: { pathname?: string; value?: AppData } } : null
    let result: unknown
    const service = { configured: true, connected: true }
    if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
    else if (name.includes('getBlobStatus')) result = service
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = {
      ok: true, envelope: request?.data.pathname === 'spend/data.json' ? { updatedAt: cloud.updatedAt, data: cloud } : null,
    }
    else if (name.includes('saveJsonBlob')) {
      const value = structuredClone(request!.data.value!)
      if (request?.data.pathname === 'spend/data.json') { cloud = value; writes.push(value) }
      result = { ok: true, updatedAt: value.updatedAt, value }
    } else { await route.continue(); return }
    await route.fulfill({
      status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: now })
  await page.goto('/spend/expenses')
  const toggle = page.getByRole('switch', { name: 'Refunded: Game', exact: true })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(page.locator('.refund-badge')).toHaveText('Refunded')
  await expect(page.locator('.header-stat strong').first()).toHaveText('₮0')
  await expect.poll(() => cloud.expenses[0]?.refundedAt).toBeTruthy()
  expect(cloud.revenue.entries[0]?.amount).toBe(1_000_000)
  expect(cloud.selfTax.accrued).toBe(0)
  await page.reload()
  await expect(toggle).toBeChecked()
  await toggle.focus()
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => cloud.expenses[0]?.refundedAt).toBeUndefined()
  expect(cloud.selfTax.accrued).toBe(15_000)
  const savedWrites = writes.length
  cloud = { ...setExpenseRefunded(cloud, 'game', true, now), updatedAt: '2026-10-24T12:00:00Z' }
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(toggle).toBeChecked()
  await page.clock.runFor(1000)
  expect(writes).toHaveLength(savedWrites)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: '/tmp/life-refund-expenses.png', fullPage: true })
  expect(errors).toEqual([])
})
