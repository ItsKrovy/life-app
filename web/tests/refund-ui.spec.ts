import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON, toCrossJSON } from 'seroval'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'
import { addExpense } from '../src/modules/spend/lib/apply-expense'
import { recordExpenseRefund } from '../src/modules/spend/lib/refund-expense'
import { survivalSnapshot } from '../src/modules/spend/lib/revenue'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('refund asks for actual cash, supports edit and undo, and refreshes remotely without echoing', async ({ page, context }) => {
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
  const refundButton = page.getByRole('button', { name: 'Буцаалт: Game', exact: true })
  const editButton = page.getByRole('button', { name: 'Засах refund: Game', exact: true })
  const actions = page.getByRole('button', { name: 'Дэлгэрэнгүй арга хэмжээ: Game', exact: true })
  const dialog = page.getByRole('dialog')
  const amount = page.getByLabel('Төгссөн хэмжээ (MNT)', { exact: true })
  await actions.click()
  await refundButton.click()
  await expect(dialog).toContainText('Анх төлсөн ₮100,000')
  await dialog.getByRole('button', { name: 'Цуцлах', exact: true }).click()
  await expect(actions).toBeVisible()
  expect(cloud.expenses[0]?.refundedAt).toBeUndefined()
  await actions.click()
  await refundButton.click()
  await amount.fill('0')
  await dialog.getByRole('button', { name: 'Буцаан төлбөр нэмэх', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Тэгээс их')
  await amount.fill('75000')
  await expect(dialog).toContainText('Adds ₮75,000 to your balance')
  await dialog.getByRole('button', { name: 'Буцаан төлбөр нэмэх', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('.refund-badge')).toHaveText('Буцаасан')
  await expect(page.locator('.expense-refund-receipt')).toHaveText('Received ₮75,000 · тэнцвэрт нэмсэн')
  await expect(page.locator('.header-stat').filter({ hasText: 'Цэвэр зардал · амьдралын хугацаа' }).locator('strong')).toHaveText('₮0')
  await expect.poll(() => cloud.expenses[0]?.refundAmount).toBe(75_000)
  expect(cloud.revenue.entries[0]?.amount).toBe(1_000_000)
  expect(cloud.selfTax.accrued).toBe(0)
  expect(survivalSnapshot(cloud.revenue, cloud.expenses, now).remaining).toBe(975_000)
  await page.goto('/spend')
  await expect(page.locator('.v2-balance-value')).toHaveText('₮975,000')
  await page.goto('/spend/expenses')
  await page.reload()
  await actions.click()
  await editButton.focus()
  await editButton.press('Enter')
  await expect(amount).toHaveValue('75000')
  await amount.fill('125000')
  await expect(dialog).toContainText('Adds ₮50,000 to your balance')
  await dialog.getByRole('button', { name: 'Буцалтгүй төлбөрийг хадгалах', exact: true }).click()
  await expect.poll(() => cloud.expenses[0]?.refundAmount).toBe(125_000)
  expect(survivalSnapshot(cloud.revenue, cloud.expenses, now).remaining).toBe(1_025_000)
  await actions.click()
  await editButton.click()
  await expect(dialog).toContainText('removes ₮125,000 таны тэнцвэрээс')
  const undo = dialog.getByRole('button', { name: 'Буцаах', exact: true })
  await undo.focus()
  await undo.press('Enter')
  await expect(actions).toBeVisible()
  await expect.poll(() => cloud.expenses[0]?.refundedAt).toBeUndefined()
  expect(cloud.expenses[0]?.refundAmount).toBeUndefined()
  expect(survivalSnapshot(cloud.revenue, cloud.expenses, now).remaining).toBe(900_000)
  expect(cloud.selfTax.accrued).toBe(0)
  const savedWrites = writes.length
  cloud = { ...recordExpenseRefund(cloud, 'game', 90_000, now), updatedAt: '2026-10-24T12:00:00Z' }
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(page.locator('.refund-badge')).toHaveText('Буцаасан')
  await expect(page.locator('.expense-refund-receipt')).toHaveText('Received ₮90,000 · тэнцвэрт нэмсэн')
  await page.clock.runFor(1000)
  expect(writes).toHaveLength(savedWrites)
  await actions.click()
  await editButton.click()
  await amount.fill('80000')
  cloud = { ...recordExpenseRefund(cloud, 'game', 95_000, now), updatedAt: '2026-10-24T12:01:00Z' }
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(amount).toHaveValue('80000')
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await dialog.screenshot({ path: '/tmp/life-refund-amount-dialog.png' })
  await dialog.getByRole('button', { name: 'Цуцлах', exact: true }).click()
  await expect(page.locator('.expense-refund-receipt')).toHaveText('Received ₮95,000 · тэнцвэрт нэмсэн')
  await page.screenshot({ path: '/tmp/life-refund-expenses.png', fullPage: true })
  expect(errors).toEqual([])
})
