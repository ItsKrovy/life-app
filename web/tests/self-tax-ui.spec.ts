import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { toCrossJSON } from 'seroval'
import { createDefaultAppData } from '../src/modules/spend/types'
import { createDefaultSettings } from '../src/modules/savings/lib/defaults'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

for (const smsFirst of [false, true]) {
  test(`self-tax confirmation and savings SMS create one transfer (${smsFirst ? 'SMS first' : 'confirmation first'})`, async ({ page, context }) => {
    await context.addCookies([{ name: 'life_session',
      value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
      url: 'http://127.0.0.1:3102', httpOnly: true }])
    const spend = createDefaultAppData()
    spend.selfTax.accrued = 277_996
    spend.revenue = { ...spend.revenue, selfTaxDue: 277_996, setupMode: 'balance',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-23', createdAt: '2026-10-23T00:00:00Z' }],
      spendFrom: '2026-10-23', endDate: '2026-11-23' }
    const savings = { ...createDefaultSettings(), reminderStartMonth: '2026-10' }
    await context.addInitScript(({ spend, savings }) => {
      if (!localStorage.getItem('life:spend-v1')) localStorage.setItem('life:spend-v1', JSON.stringify(spend))
      if (!localStorage.getItem('mnt-planner-v1')) localStorage.setItem('mnt-planner-v1', JSON.stringify(savings))
    }, { spend, savings })
    await page.route('**/_serverFn/**', async (route) => {
      const name = Buffer.from(new URL(route.request().url()).pathname.split('/').pop()!, 'base64url').toString()
      const service = { configured: false, connected: false }
      let result: unknown
      if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
      else if (name.includes('getBlobStatus')) result = service
      else if (name.includes('/subscriptions/lib/fx.functions')) result = { version: 1, updatedAt: '', bills: [], payments: [] }
      else { await route.continue(); return }
      await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
        body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })) })
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install({ time: new Date('2026-10-23T06:00:00Z') })
    if (!smsFirst) {
      await page.goto('/spend/settings')
      await page.getByLabel('Current balance (MNT)', { exact: true }).fill('1000000')
      await page.getByLabel('End date', { exact: true }).fill('2026-11-23')
      await page.getByRole('button', { name: 'Save current balance', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: 'Loans', exact: true })).toBeVisible()
      await dialog.getByRole('button', { name: 'No', exact: true }).click()
      await expect(dialog.getByRole('heading', { name: 'Start this cycle', exact: true })).toBeVisible()
      await dialog.getByRole('button', { name: 'Yes', exact: true }).click()
      await expect(dialog).toHaveCount(0)
    }
    await page.goto('/spend/expenses')
    const reminders = page.getByRole('region', { name: 'Savings reminders' })
    await expect(reminders).toContainText('277,996')
    await expect(page.getByRole('button', { name: /Mark .* sent|Zero the pot/ })).toHaveCount(0)
    const ingestSms = async () => page.evaluate(async () => {
      const smsPath = '/src/modules/spend/lib/sms.ts'
      const storePath = '/src/modules/spend/lib/store.ts'
      const { applySms } = await import(smsPath)
      const { spendStore } = await import(storePath)
      spendStore.set(applySms(spendStore.get(),
        '110*****02 has been debited with 277,996.00. Date: 2026-10-23. Remarks: saving Balance: 722,004.00,',
        new Date()).data)
    })
    if (smsFirst) await ingestSms()
    await reminders.getByRole('spinbutton').fill('277996')
    await reminders.getByRole('button', { name: 'Record transfer', exact: true }).click()
    await expect(reminders).toHaveCount(0)
    if (!smsFirst) await ingestSms()
    const state = await page.evaluate(() => ({
      spend: JSON.parse(localStorage.getItem('life:spend-v1')!),
      savings: JSON.parse(localStorage.getItem('mnt-planner-v1')!),
    }))
    expect(state.spend.selfTax.accrued).toBe(0)
    expect(state.spend.expenses).toHaveLength(1)
    expect(state.spend.expenses[0].kind).toBe('self_tax')
    expect(state.spend.expenses[0].smsKey).toBeTruthy()
    expect(state.savings.balance).toBe(savings.balance + 277_996)
    await expect(page.locator('.expense-item')).toHaveCount(1)
    await expect(page.locator('.expense-item')).toContainText('Not spending')
    await page.reload()
    await expect(reminders).toHaveCount(0)
    await expect(page.locator('.expense-item')).toHaveCount(1)
    expect(errors).toEqual([])
  })
}
