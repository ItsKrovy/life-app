import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { serverResult } from './fixtures/server-result'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar', hasTouch: true })

test('manual expense source can be set on create or corrected without undoing a bill', async ({ page, context }) => {
  await context.addCookies([{ name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true }])
  const spend = createDefaultAppData()
  const date = '2026-11-07'
  spend.revenue = { payday: 22, setupMode: 'balance', spendFrom: '2026-11-01', endDate: '2026-11-30',
    entries: [{ id: 'cycle', amount: 100000, receivedOn: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' }] }
  const linked = { id: 'power', category: 'bills', note: 'Power', date, amount: 12000, createdAt: '2026-11-07T01:00:00Z',
    billId: 'utility', billOccurrenceId: '["utility","2026-11-07"]', billLinkedExpense: true, kind: 'reserved' as const }
  spend.expenses = [linked, { id: 'bank', note: 'Bank', date, category: 'food', amount: 1000,
    createdAt: '2026-11-07T02:00:00Z', smsKey: 'bank-transaction' }]
  await context.addInitScript(data => {
    if (!localStorage.getItem('life:spend-v1')) localStorage.setItem('life:spend-v1', JSON.stringify(data))
  }, spend)
  await context.route('**/_serverFn/**', async route => {
    const name = Buffer.from(new URL(route.request().url()).pathname.split('/').pop()!, 'base64url').toString()
    const service = { configured: false, connected: false }
    if (!name.includes('getStorageStatus') && !name.includes('getBlobStatus')) return route.continue()
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: serverResult(name.includes('getStorageStatus') ? { blob: service, supabase: service, coordinator: service } : service) })
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-11-07T04:00:00Z') })
  const stored = () => page.evaluate(() => (JSON.parse(localStorage.getItem('life:spend-v1')!) as AppData).expenses)
  const dialog = page.getByRole('dialog')
  const toggle = dialog.getByRole('switch', { name: 'Өөр эх үүсвэрээс төлсөн' })
  const edit = async (note: string) => {
    const row = page.locator('.expense-item').filter({ hasText: note }).first()
    await row.locator('.expense-menu-trigger').click()
    await row.getByRole('button', { name: 'Засах', exact: true }).click()
    await expect(dialog).toBeVisible()
  }
  const save = async () => {
    await dialog.getByRole('button', { name: 'Өөрчлөлт хадгалах' }).click()
    await expect(dialog).toHaveCount(0)
  }
  await page.goto('/spend')
  await expect(page.locator('.v2-balance-value')).toHaveText('₮87,000')
  await page.getByRole('button', { name: 'Зарлага нэмэх', exact: true }).click()
  await expect(toggle).not.toBeChecked()
  await dialog.locator('#amount').fill('23000')
  await dialog.locator('#note').fill('Internet')
  await toggle.press('Space')
  await expect(toggle).toBeChecked()
  await dialog.getByRole('button', { name: 'Зарлага нэмэх', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await stored()).find(e => e.note === 'Internet')?.differentSource).toBe(true)
  await expect(page.locator('.v2-balance-value')).toHaveText('₮87,000')
  await page.evaluate(() => localStorage.setItem('life-v2-theme', 'light'))
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/spend/transactions')
  await edit('Power')
  await expect(dialog.locator('#amount')).toBeDisabled()
  await expect(toggle).not.toBeChecked()
  await toggle.tap()
  await expect(toggle).toBeChecked()
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await save()
  await expect.poll(async () => (await stored()).find(e => e.id === linked.id)).toMatchObject({ ...linked, differentSource: true })
  await page.goto('/spend')
  await expect(page.locator('.v2-balance-value')).toHaveText('₮99,000')
  await page.goto('/spend/transactions')
  const internet = page.locator('.expense-item').filter({ hasText: 'Internet' }).first()
  await internet.locator('.expense-menu-trigger').click()
  await internet.getByRole('button', { name: 'Буцаалт: Internet' }).click()
  await expect(dialog).toContainText('дансны үлдэгдэл өөрчлөгдөхгүй')
  await dialog.getByRole('button', { name: 'Буцаан төлбөр нэмэх', exact: true }).click()
  await expect(internet).toContainText('дансны үлдэгдэл өөрчлөгдөөгүй')
  await page.goto('/spend')
  await expect(page.locator('.v2-balance-value')).toHaveText('₮99,000')
  await page.goto('/spend/transactions')
  await edit('Power')
  await expect(toggle).toBeChecked()
  await toggle.tap()
  await save()
  await expect.poll(async () => (await stored()).find(e => e.id === linked.id)?.differentSource).toBeUndefined()
  expect((await stored()).find(e => e.id === linked.id)).toMatchObject(linked)
  await edit('Bank')
  await expect(toggle).toHaveCount(0)
  expect(errors).toEqual([])
})
