import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { fromJSON, toCrossJSON } from 'seroval'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { createDefaultAppData, type AppData, type BankTransaction } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

test('betting filters statistics and saves a rebet and bank-confirmed withdrawal without interrupting other tabs', async ({ page, context }) => {
  const start = new Date('2026-12-02T04:00:00Z')
  const placedAt = '2026-12-02T03:30:00.000Z'
  const secondNote = 'Second stake to flag'
  const debit: BankTransaction = {
    id: 'stake-debit', direction: 'expense', amount: 10_000, balance: 90_000,
    date: '2026-12-02', occurredAt: placedAt, recordedAt: placedAt, note: 'Initial stake',
    sequence: 1,
  }
  const olderBets = [
    { date: '2026-11-30', amount: 2000 },
    { date: '2026-10-29', amount: 3000 },
    { date: '2025-10-29', amount: 7000 },
  ].map(({ date, amount }) => {
    const at = date + 'T04:00:00.000Z'
    return {
      id: 'legacy-' + date, amount, date, createdAt: at, category: 'other',
      note: 'Legacy win', bet: { odds: 2, status: 'won', updatedAt: at },
    }
  })
  let cloud = normalizeAppData({
    ...createDefaultAppData(), updatedAt: start.toISOString(),
    expenses: [{
      id: 'stake-expense', smsKey: debit.id, amount: debit.amount, category: 'other',
      note: debit.note, date: debit.date, createdAt: placedAt,
      bet: { odds: 1.8, status: 'pending', updatedAt: placedAt },
    }, {
      id: 'second-stake', amount: 5000, category: 'other',
      note: secondNote, date: debit.date, createdAt: placedAt,
    }, ...olderBets],
    bankTransactions: [debit],
  })
  let spendWrites = 0

  await context.addCookies([{
    name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true,
  }])
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    if (!name.includes('/lib/blob.functions')) {
      await route.continue()
      return
    }
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as {
      data: { pathname?: string; value?: AppData }
    } : null
    const service = { configured: true, connected: true }
    let result: unknown
    if (name.includes('getStorageStatus')) result = { blob: service, supabase: service, coordinator: service }
    else if (name.includes('getBlobStatus')) result = service
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = {
      ok: true, envelope: request?.data.pathname === 'spend/data.json'
        ? { updatedAt: cloud.updatedAt, data: cloud } : null,
    }
    else if (name.includes('saveJsonBlob')) {
      const value = request?.data.value
      if (request?.data.pathname === 'spend/data.json' && value) {
        spendWrites += 1
        cloud = normalizeAppData(value)
      }
      result = { ok: true, updatedAt: value?.updatedAt, value }
    } else {
      await route.continue()
      return
    }
    await route.fulfill({
      status: 200, headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    })
  })

  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: start })
  await page.goto('/spend')
  const warning = page.getByRole('banner').getByRole('link', { name: '1 бооцоо шийдээгүй байна' })
  const bettingTab = page.getByRole('navigation', { name: 'Зарлага', exact: true })
    .getByRole('link', { name: 'Бооцоо', exact: true })
  const outcome = page.getByRole('heading', { name: 'Энэ бооцоо хожсон уу?' })
  const nextStep = page.getByRole('heading', { name: 'Дахин бооцоо тавьсан уу?' })
  const withdrawal = page.getByRole('heading', { name: 'Энэ орлого бооцооны мөнгө мөн үү?' })
  const confirmIncome = page.getByRole('button', { name: 'Тийм, энэ орлого мөн', exact: true })
  const savedBet = () => cloud.expenses.find(row => row.id === 'stake-expense')?.bet

  await expect(warning).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('link', { name: 'Тоглоомын талбай', exact: true }).click()
  await expect(page).toHaveURL(/\/spend\/what-if$/)
  await expect(warning).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Тоглолтын ерөнхий мэдээлэл' })).toHaveCount(0)
  await warning.click()
  await expect(page).toHaveURL(/\/spend\/betting$/)
  await expect(page.getByRole('heading', { name: 'Бооцоо', exact: true, level: 1 })).toBeVisible()
  await expect(outcome).toBeVisible()
  const summary = page.getByRole('region', { name: 'Статистик', exact: true })
  const periods = summary.getByRole('tablist', { name: 'Бооцооны статистикийн хугацаа' })
  const netFor = (period: string) => summary.getByRole('tabpanel', { name: period, exact: true })
    .getByText('Цэвэр үр дүн', { exact: true }).locator('..').locator('dd')
  const allTime = periods.getByRole('tab', { name: 'Бүх цаг үе', exact: true })
  await expect(allTime).toHaveAttribute('aria-selected', 'true')
  await expect(netFor('Бүх цаг үе')).toHaveText('+₮12,000')
  const week = periods.getByRole('tab', { name: 'Энэ 7 хоног', exact: true })
  await week.click()
  await expect(netFor('Энэ 7 хоног')).toHaveText('+₮2,000')
  await expect(outcome).toBeVisible()
  await week.press('ArrowRight')
  const month = periods.getByRole('tab', { name: 'Энэ сар', exact: true })
  await expect(month).toBeFocused()
  await expect(netFor('Энэ сар')).toHaveText('₮0')
  await month.press('ArrowRight')
  await expect(netFor('Энэ жил')).toHaveText('+₮5,000')
  await expect(outcome).toBeVisible()
  await allTime.click()
  await expect(netFor('Бүх цаг үе')).toHaveText('+₮12,000')
  await page.getByRole('button', { name: 'Хожсон', exact: true }).click()
  await page.getByLabel('Нийт буцаан авсан дүн').fill('17500.5')
  await page.getByRole('button', { name: 'Дүнг батлах', exact: true }).click()
  await expect(nextStep).toBeVisible()
  await expect(warning).toHaveCount(0)
  await expect.poll(() => savedBet()?.workflow?.sessions[0]?.payout).toBe(17_500.5)
  expect(savedBet()?.status).toBe('won')

  await page.getByRole('link', { name: 'Гүйлгээ', exact: true }).click()
  await expect(page).toHaveURL(/\/spend\/transactions$/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await bettingTab.click()
  await expect(nextStep).toBeVisible()
  await page.reload()
  await expect(nextStep).toBeVisible()

  await page.getByRole('button', { name: 'Тийм, дахин тавьсан', exact: true }).click()
  await page.getByLabel('Дараагийн бооцооны дүн').fill('7500')
  await page.getByRole('button', { name: 'Бооцоо бүртгэх', exact: true }).click()
  await expect(outcome).toBeVisible()
  await expect(warning).toBeVisible()
  await page.getByRole('button', { name: 'Хожсон', exact: true }).click()
  await page.getByLabel('Нийт буцаан авсан дүн').fill('14500')
  await page.getByRole('button', { name: 'Дүнг батлах', exact: true }).click()
  await expect(nextStep).toBeVisible()
  await page.getByRole('button', { name: 'Мөнгөө татсан', exact: true }).click()
  await expect(nextStep).toHaveCount(0)
  await expect(confirmIncome).toHaveCount(0)

  const afterWithdrawal = new Date('2026-12-02T04:15:00Z')
  const otherCreditTime = '2026-12-02T04:10:00.000Z'
  const otherCredit: BankTransaction = {
    id: 'other-credit', direction: 'income', amount: 24_500.5, balance: 114_500.5,
    date: '2026-12-02', occurredAt: otherCreditTime, recordedAt: otherCreditTime,
    note: 'Unrelated income', sequence: 2,
  }
  const credit: BankTransaction = {
    id: 'withdrawal-credit', direction: 'income', amount: 24_450.5, balance: 138_951,
    date: '2026-12-02', occurredAt: afterWithdrawal.toISOString(), recordedAt: afterWithdrawal.toISOString(),
    note: 'Betting withdrawal', sequence: 3,
  }
  await expect.poll(() => savedBet()?.workflow?.withdrawalRequestedAt).toBeTruthy()
  expect(savedBet()?.workflow?.sessions.map(({ stake, payout, status }) => ({ stake, payout, status }))).toEqual([
    { stake: 10_000, payout: 17_500.5, status: 'won' },
    { stake: 7_500, payout: 14_500, status: 'won' },
  ])
  const writesBeforeRefresh = spendWrites
  await page.clock.setSystemTime(afterWithdrawal)
  const bankTransactions = [credit, otherCredit, debit]
  cloud = normalizeAppData({ ...cloud, bankTransactions, updatedAt: afterWithdrawal.toISOString() })
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(withdrawal).toBeVisible()
  await expect(page.getByText(otherCredit.note, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Өөр орлого сонгох' }).click()
  await page.getByRole('button', { name: /Betting withdrawal/ }).click()
  await expect(page.getByText(credit.note, { exact: true })).toBeVisible()
  expect(spendWrites).toBe(writesBeforeRefresh)
  await confirmIncome.click()
  await expect(withdrawal).toHaveCount(0)
  await expect.poll(() => cloud.incomeBetFlags?.find(flag => flag.id === credit.id)?.flagged).toBe(true)
  expect(savedBet()?.workflow?.withdrawalTransactionId).toBe(credit.id)
  expect(cloud.incomeBetFlags?.some(flag => flag.id === otherCredit.id)).toBe(false)
  expect(cloud.bankTransactions).toEqual(bankTransactions)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Түүх', exact: true })).toBeVisible()
  await expect(nextStep).toHaveCount(0)
  await expect(withdrawal).toHaveCount(0)
  await page.getByRole('link', { name: 'Гүйлгээ харах', exact: true }).click()
  await page.getByRole('button', { name: `Дэлгэрэнгүй арга хэмжээ: ${secondNote}` }).click()
  await page.getByRole('button', { name: 'Бооцоо гэж тэмдэглэх', exact: true }).click()
  await page.getByLabel('Аравтын коэффициент').fill('1.61')
  await page.getByRole('button', { name: 'Тэмдэглэх', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await warning.click()
  await expect(outcome).toBeVisible()
  await page.getByRole('button', { name: 'Хожигдсон', exact: true }).click()
  await expect(outcome).toHaveCount(0)
  await expect.poll(() => cloud.expenses.find(row => row.id === 'second-stake')?.bet?.status).toBe('lost')
  const loss = page.getByRole('region', { name: 'Түүх', exact: true }).getByText('-5,000', { exact: true })
  await expect(loss).toBeVisible()
  await page.setViewportSize({ width: 320, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(errors).toEqual([])
})
