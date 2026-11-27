import { createHash } from 'node:crypto'
import { expect, test, type BrowserContext } from '@playwright/test'
import { fromJSON, toCrossJSON } from 'seroval'
import { normalizeAppData } from '../src/modules/spend/lib/appData'
import { emptySteamWishlist, needsSteamPriceCheck, type SteamWish, type SteamWishChange } from '../src/modules/spend/lib/steam-wishlist'
import { createDefaultAppData, type AppData } from '../src/modules/spend/types'

test.use({ timezoneId: 'Asia/Ulaanbaatar' })

async function wishlistFixture(context: BrowserContext) {
  await context.addCookies([{
    name: 'life_session',
    value: createHash('sha256').update('mnt-session-v1:fixture-password').digest('hex'),
    url: 'http://127.0.0.1:3102', httpOnly: true,
  }])
  let cloud = normalizeAppData({
    ...createDefaultAppData(), updatedAt: '2026-10-24T00:00:00.000Z',
    revenue: { payday: 22, setupMode: 'balance', spendFrom: '2026-10-01', endDate: '2026-11-01',
      entries: [{ id: 'cycle', amount: 1_000_000, receivedOn: '2026-10-01', createdAt: '2026-10-01T00:00:00.000Z' }] },
    wishes: [
      { id: 'older', name: 'Cable', amount: 50_000, createdAt: '2026-10-17T00:00:00.000Z' },
      { id: 'newer', name: 'Important monitor', amount: 900_000, createdAt: '2026-10-24T00:00:00.000Z' },
    ],
  })
  const writes: AppData[] = []
  let steam = emptySteamWishlist()
  let steamActions = 0
  let priceChecks = 0
  await context.route('**/_serverFn/**', async route => {
    const url = new URL(route.request().url())
    const name = Buffer.from(url.pathname.split('/').pop()!, 'base64url').toString()
    const payload = route.request().postData() ?? url.searchParams.get('payload')
    const request = payload ? fromJSON(JSON.parse(payload)) as {
      data: { pathname?: string; value?: AppData }
    } : null
    let result: unknown
    if (name.includes('updateSteamWish')) {
      const change = request!.data as unknown as SteamWishChange
      steamActions++
      steam = { updatedAt: `2026-10-24T04:00:0${steamActions}.000Z`, items:
        change.action === 'add' ? [...steam.items, {
          id: change.id, name: change.name || 'Red Dead Redemption', appId: change.appId,
          manualSale: null, steamSale: null, checkedAt: null, regularPriceUsdCents: null,
        }] : change.action === 'discount' ? steam.items.map(item =>
          item.id === change.id ? { ...item, manualSale: change.sale } : item)
          : steam.items.filter(item => item.id !== change.id),
      }
      result = { ok: true }
    } else if (name.includes('checkMissingSteamPrices')) {
      priceChecks++
      const pending = steam.items.filter(needsSteamPriceCheck)
      const checked = pending.filter(item => item.appId === 1145360)
      if (checked.length > 0) {
        const at = '2026-10-24T04:00:01.000Z'
        steam = { updatedAt: at, items: steam.items.map(item => checked.includes(item)
          ? { ...item, regularPriceUsdCents: 2499, regularPriceChecked: true, checkedAt: at }
          : item) }
      }
      result = { checked: checked.length, unavailable: pending.length - checked.length }
    } else if (name.includes('getBillRates')) {
      result = { retrievedAt: '2026-10-24T04:00:00.000Z', rates: [{
        baseCurrency: 'USD', quoteCurrency: 'MNT', provider: 'tdb', rate: '3600',
        rateType: 'non_cash_sell', rateDate: '2026-10-24', fetchedAt: '2026-10-24T00:00:00Z',
      }], dailyChanges: [], incomeRate: null }
    } else if (!name.includes('/lib/blob.functions')) { await route.continue(); return }
    else if (name.includes('getStorageStatus')) {
      const service = { configured: true, connected: true }
      result = { blob: service, supabase: service, coordinator: service }
    } else if (name.includes('getBlobStatus')) result = { configured: true, connected: true }
    else if (name.includes('loadPlannerStateFromBlob')) result = { ok: true, envelope: null }
    else if (name.includes('loadJsonBlob')) result = {
      ok: true,
      envelope: request?.data.pathname === 'spend/data.json' ? { updatedAt: cloud.updatedAt, data: cloud }
        : request?.data.pathname === 'spend/steam-wishlist.json' && steam.updatedAt ? { updatedAt: steam.updatedAt, data: steam } : null,
    }
    else if (name.includes('saveJsonBlob')) {
      const value = structuredClone(request!.data.value!)
      if (request?.data.pathname === 'spend/data.json') {
        cloud = value
        writes.push(value)
      }
      result = { ok: true, updatedAt: value.updatedAt, value }
    } else { await route.continue(); return }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', 'x-tss-serialized': 'true' },
      body: JSON.stringify(toCrossJSON({ result, error: undefined, context: {} })),
    })
  })
  return {
    cloud: () => cloud, writes, priceChecks: () => priceChecks,
    seedSteamBudget: (items: SteamWish[]) => {
      steam = { updatedAt: '2026-10-24T04:00:00.000Z', items }
      cloud.revenue = {
        payday: 22, setupMode: 'balance', spendFrom: '2026-10-24', endDate: '2026-10-31',
        entries: [{ id: 'cycle', amount: 800_000, receivedOn: '2026-10-24', createdAt: '2026-10-24T00:00:00.000Z' }],
      }
    },
    remotePriority: (priority: boolean) => {
      cloud = { ...cloud, updatedAt: '2026-10-24T12:00:00.000Z',
        wishes: cloud.wishes.map(w => w.id === 'newer' ? { ...w, priority } : w) }
    },
  }
}

test('priority changes tracking, persists, clears with keyboard, and refreshes from another device without echoing', async ({ page, context }) => {
  const fixture = await wishlistFixture(context)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.install({ time: new Date('2026-10-24T04:00:00.000Z') })
  await page.goto('/spend')
  const tracked = page.locator('.wish-card h2')
  await expect(tracked).toHaveText('Cable')
  await page.getByRole('checkbox', { name: 'Нэн тэргүүнд тавих Important monitor', exact: true }).check()
  await expect(tracked).toHaveText('Important monitor')
  await expect(page.getByRole('checkbox', { name: 'Нэн тэргүүнд тавих Important monitor', exact: true })).toBeChecked()
  await expect.poll(() => fixture.cloud().wishes.find(w => w.id === 'newer')?.priority).toBe(true)
  await page.reload()
  await expect(tracked).toHaveText('Important monitor')
  await page.goto('/spend/wishlist')
  await page.getByRole('tab', { name: 'Хадгаламжийн зорилго', exact: true }).click()
  const goals = page.getByRole('list', { name: 'Авах жагсаалтын зорилтууд' }).getByRole('listitem')
  await expect(goals.first()).toContainText('Important monitor')
  const toggle = page.getByRole('checkbox', { name: 'Нэн тэргүүнд тавих Important monitor', exact: true })
  await toggle.focus()
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => fixture.cloud().wishes.find(w => w.id === 'newer')?.priority).toBe(false)
  await page.goto('/spend')
  await expect(tracked).toHaveText('Cable')
  const savedWrites = fixture.writes.length
  fixture.remotePriority(true)
  await page.evaluate(async () => {
    const path = '/src/lib/sync-registry.ts'
    const { refreshDocuments } = await import(path)
    await refreshDocuments(['spend/data.json'])
  })
  await expect(tracked).toHaveText('Important monitor')
  await page.clock.runFor(1000)
  expect(fixture.writes).toHaveLength(savedWrites)
  expect(errors).toEqual([])
})

test('priority creation and completion work on small screens', async ({ page, context }) => {
  const fixture = await wishlistFixture(context)
  await page.clock.install({ time: new Date('2026-10-24T04:00:00.000Z') })
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/spend/wishlist')
  await page.getByRole('tab', { name: 'Хадгаламжийн зорилго', exact: true }).click()
  await page.getByLabel('Та юунд хэмнэж байна вэ?').fill('Urgent keyboard')
  await page.getByLabel('Үнийн дүн (MNT)', { exact: true }).fill('800000')
  await page.getByRole('checkbox', { name: 'Үүнийг нэн тэргүүнд оруулах', exact: true }).check()
  await page.getByRole('button', { name: 'Энэ зорилгыг хадгалах', exact: true }).click()
  await expect.poll(() => fixture.cloud().wishes.find(w => w.name === 'Urgent keyboard')?.priority).toBe(true)
  await expect(page.getByRole('checkbox', { name: 'Үүнийг нэн тэргүүнд оруулах', exact: true })).not.toBeChecked()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: '/tmp/life-wishlist-priority-goals.png', fullPage: true })
  await page.goto('/spend')
  await expect(page.locator('.wish-card h2')).toHaveText('Urgent keyboard')
  await page.screenshot({ path: '/tmp/life-wishlist-priority-dashboard.png', fullPage: true })
  page.on('dialog', dialog => dialog.accept())
  await page.locator('.wish-card').getByRole('button', { name: 'Марк худалдан авсан', exact: true }).click()
  await expect(page.locator('.wish-card h2')).toHaveText('Cable')
  await expect.poll(() => fixture.cloud().wishes.find(w => w.name === 'Urgent keyboard')?.boughtAt).toBeTruthy()
  await page.reload()
  await expect(page.locator('.wish-card h2')).toHaveText('Cable')
})


test('Steam wishlist saves a game without a deadline, then edits and clears a manual sale', async ({ page, context }) => {
  await wishlistFixture(context)
  await page.clock.install({ time: new Date('2026-10-24T04:00:00.000Z') })
  await page.setViewportSize({ width: 320, height: 844 })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/spend')
  await page.getByRole('navigation', { name: 'Зарлага' }).getByRole('link', { name: 'Авах жагсаалт' }).click()
  await expect(page.getByRole('tab', { name: 'Steam', selected: true })).toBeVisible()
  await page.getByRole('button', { name: 'Тоглоом нэмэх' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Steam дэлгүүрийн холбоос эсвэл аппликейшний ID').fill('https://store.steampowered.com/app/2668510/')
  await dialog.getByRole('button', { name: 'Тоглоом нэмэх' }).click()
  const game = page.getByRole('listitem').filter({ hasText: 'Red Dead Redemption' })
  await expect(game.getByText('Steam шалгалтыг хүлээж байна')).toBeVisible()
  await page.reload()
  await game.getByRole('button', { name: 'Хямдрал нэмэх' }).click()
  await dialog.getByLabel('Хямрал (%)').fill('75')
  await dialog.getByLabel('Борлуулалтын үнэ (USD)').fill('14.99')
  await dialog.getByLabel('Борлуулалтын сүүлийн өдөр (Улаанбаатар)').fill('2026-10-30')
  await dialog.getByRole('button', { name: 'Хямдралыг хадгалах' }).click()
  await expect(game).toContainText('$14.99 USD')
  await expect(game).toContainText('53,964₮')
  await expect(game).toContainText('6 хоног үлдлээ')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Гэрэлтэй горимд шилжих' }).click()
  await expect(game).toContainText('53,964₮')
  await page.clock.setSystemTime(new Date('2026-10-31T01:00:00.000Z'))
  await page.clock.runFor(60_100)
  await expect(game.getByText('Steam шалгалтыг хүлээж байна')).toBeVisible()
  await game.getByRole('button', { name: 'Хямдрал засах' }).click()
  await dialog.getByRole('button', { name: 'Уулзсан гарын үнийн хөнгөлөлт' }).click()
  await expect(game.getByRole('button', { name: 'Хямдрал нэмэх' })).toBeVisible()
  await game.getByRole('button', { name: 'Хасах Red Dead Redemption' }).click()
  await dialog.getByRole('button', { name: 'Тоглоомыг устгах' }).click()
  await expect(page.getByText('Таны Steam хүсэлт жагсаалт хоосон байна.')).toBeVisible()
  expect(errors).toEqual([])
})

test('Steam wishlist shows regular prices and allocates leftover in price order in both themes', async ({ page, context }) => {
  const fixture = await wishlistFixture(context)
  const game = { appId: null, manualSale: null, steamSale: null, checkedAt: '2026-10-24T00:00:00Z' }
  fixture.seedSteamBudget([
    { ...game, id: 'expensive', name: 'Third Game', regularPriceUsdCents: 2999 },
    { ...game, id: 'missing', name: 'Unknown Price', regularPriceUsdCents: null },
    { ...game, id: 'middle', name: 'Second Game', regularPriceUsdCents: 1999 },
    { ...game, id: 'sale', name: 'First Game', regularPriceUsdCents: 5999,
      steamSale: { percent: 75, priceUsdCents: 1499, endsAt: '2026-10-30T16:00:00.000Z' } },
  ])
  await page.clock.install({ time: new Date('2026-10-24T04:00:00.000Z') })
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/spend/wishlist')
  const list = page.getByRole('region', { name: 'Steam-ийн авах жагсаалт' }).getByRole('list')
  await expect(list.getByRole('heading')).toHaveText(['First Game', 'Second Game', 'Third Game', 'Unknown Price'])
  await expect(list.getByRole('listitem').nth(1)).toContainText('$19.99 USD ≈ 71,964₮')
  await expect(list.getByRole('progressbar', { name: 'Үлдсэн даатгал First Game' })).toHaveAttribute('aria-valuenow', '100')
  await expect(list.getByRole('progressbar', { name: 'Үлдсэн даатгал Second Game' })).toHaveAttribute('aria-valuenow', '63')
  await expect(list.getByRole('progressbar', { name: 'Үлдсэн даатгал Third Game' })).toHaveAttribute('aria-valuenow', '0')
  await expect(list.getByRole('progressbar', { name: 'Үлдсэн даатгал Unknown Price' })).toHaveCount(0)
  const add = page.getByRole('button', { name: 'Тоглоом нэмэх' })
  await expect(add).toHaveCSS('color', 'oklch(0.205 0 0)')
  await expect(add).toHaveCSS('background-color', 'oklch(0.922 0 0)')
  await page.getByRole('button', { name: 'Гэрэлтэй горимд шилжих' }).click()
  await expect(add).toHaveCSS('color', 'oklch(0.985 0 0)')
  await expect(add).toHaveCSS('background-color', 'oklch(0.205 0 0)')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.clock.setSystemTime(new Date('2026-10-31T01:00:00.000Z'))
  await page.clock.runFor(60_100)
  await expect(list.getByRole('heading')).toHaveText(['Second Game', 'Third Game', 'First Game', 'Unknown Price'])
  await expect(list.getByRole('listitem').nth(2)).toContainText('$59.99 USD ≈ 215,964₮')
})

test('opening an existing Steam wishlist fills in missing prices once', async ({ page, context }) => {
  const fixture = await wishlistFixture(context)
  fixture.seedSteamBudget([{
    id: 'legacy', appId: 1145360, name: 'Hades', manualSale: null, steamSale: null,
    regularPriceUsdCents: null, checkedAt: '2026-10-24T00:00:00Z',
  }])
  await page.clock.install({ time: new Date('2026-10-24T04:00:00.000Z') })
  await page.goto('/spend/wishlist')
  await expect(page.getByText('$24.99 USD ≈ 89,964₮')).toBeVisible()
  expect(fixture.priceChecks()).toBe(1)
  await page.reload()
  await expect(page.getByText('$24.99 USD ≈ 89,964₮')).toBeVisible()
  expect(fixture.priceChecks()).toBe(1)
})
