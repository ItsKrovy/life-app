import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'

const base = 'http://127.0.0.1:3012'
const browser = await chromium.launch()
const failures = []
const screenshots = 'test-results'
await mkdir(screenshots, { recursive: true })

function monitor(page) {
  page.setDefaultTimeout(4500)
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') failures.push(msg.text().slice(0, 200))
  })
  page.on('response', (response) => {
    if (response.status() !== 200) failures.push('HTTP ' + response.status())
  })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (
      url.origin !== base ||
      request.method() !== 'GET' ||
      (url.pathname !== '/' && !url.pathname.startsWith('/assets/'))
    )
      failures.push('Unexpected request ' + url.pathname)
  })
}
async function checkLayout(page) {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'Overflow at ' + page.viewportSize().width + ' on ' + page.url(),
  )
}
async function shot(page, name) {
  await checkLayout(page)
  await page.screenshot({
    path: screenshots + '/' + name + '.png',
    fullPage: !String(name).includes('entry'),
    animations: 'disabled',
  })
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const link = (scope, name) => scope.getByRole('link', { name, exact: true })

try {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  monitor(page)
  const dialog = page.getByRole('dialog')
  const nav = (name) => link(page.locator('.sidebar'), name).click()
  const amount = dialog.locator('[name=amount]')
  const title = dialog.locator('[name=name]')
  const save = async () => {
    await button(dialog, 'Хадгалах').click()
    await expect(dialog).toHaveCount(0)
  }
  const balance = page.getByTestId('balance')
  const response = await page.goto(base)
  assert.match(response.headers()['content-security-policy'], /connect-src 'none'/)
  for (const path of ['/api', '/.env', '/src/main.tsx', '/package.json']) {
    assert.equal((await page.request.get(base + path)).status(), 404)
  }
  await expect(balance).toHaveText('4,286,500 ₮')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForSelector('.recharts-area-curve')
  for (const [width, height] of [
    [320, 720],
    [390, 844],
    [768, 1000],
    [1280, 800],
    [1440, 980],
  ]) {
    await page.setViewportSize({ width, height })
    await shot(page, width)
  }
  await button(page, 'Цэс хураах').click()
  await button(page, 'Цэс дэлгэх').click()
  await button(page, 'Үлдэгдэл нуух').click()
  await expect(balance).toHaveText('••••••')
  await button(page, 'Үлдэгдэл харуулах').click()
  await page.getByLabel('Графикийн хугацаа').selectOption('30')
  await expect(page.locator('.chart-total strong')).toHaveText('1,740,300 ₮')
  await page.getByLabel('Графикийн хугацаа').selectOption('14')
  await page.getByLabel('Графикийн хугацаа').selectOption('7')
  await expect(page.locator('.chart-total strong')).toHaveText('417,100 ₮')
  console.log('✓ Preview boundary, five widths, navigation, balance privacy and spending chart')

  await button(page, 'Зарлага нэмэх').click()
  await expect(amount).toBeFocused()
  await amount.fill('0')
  await title.fill('Жишээ талх')
  await button(dialog, 'Хадгалах').click()
  await expect(dialog).toBeVisible()
  await amount.fill('3000')
  await dialog.locator('select').selectOption('Хүнс')
  await shot(page, 'entry')
  await save()
  await expect(balance).toHaveText('4,283,500 ₮')
  await expect(page.locator('.donut strong')).toHaveText('68%')
  await expect(page.locator('.chart-total strong')).toHaveText('420,100 ₮')
  await page.reload()
  await expect(balance).toHaveText('4,283,500 ₮')
  await page.locator('.entry').filter({ hasText: 'Жишээ талх' }).click()
  await amount.fill('4000')
  await save()
  await expect(balance).toHaveText('4,282,500 ₮')
  await button(page, 'Төсөв засах').click()
  await amount.fill('50000')
  await save()
  await expect(page.locator('.budget')).toContainText('Хэтэрсэн')
  await button(page, 'Зарлага нэмэх').click()
  await button(dialog, 'Орлого').click()
  await amount.fill('4000')
  await title.fill('Жишээ урамшуулал')
  await save()
  await expect(balance).toHaveText('4,286,500 ₮')
  await expect(page.locator('.chart-total strong')).toHaveText('421,100 ₮')
  await page.keyboard.press('Control+k')
  const query = dialog.getByRole('combobox')
  await query.fill('Жишээ талх')
  await page.keyboard.press('Enter')
  await button(dialog, 'Устгах').click()
  await expect(balance).toHaveText('4,290,500 ₮')
  await button(page, 'Хайх').click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  console.log('✓ Create, validate, reload, edit, budget overrun, income, keyboard search and delete')

  await button(page, 'Мэдэгдэл').click()
  await button(dialog, 'Уншсанаар тэмдэглэх').click()
  await expect(page.locator('.bell i')).toHaveCount(0)
  await page.locator('.soon .list-row').first().click()
  await button(dialog, 'Төлөх').click()
  await expect(page.locator('.soon')).not.toContainText('Netflix')
  await page.locator('.recent .entry').first().click()
  await button(dialog, 'Гүйлгээг буцаах').click()
  await expect(page.locator('.soon')).toContainText('Netflix')
  await nav('Хуримтлал')
  await button(page, 'Зорилго нэмэх').click()
  await amount.fill('50000')
  await title.fill('Жишээ зорилго')
  await save()
  await button(page, 'Мөнгө нэмэх').first().click()
  await amount.fill('20000')
  await save()
  await expect(page.locator('.meter').first()).toContainText('40%')
  await nav('Зээл')
  await page.locator('.list-row').first().click()
  await amount.fill('20000')
  await button(dialog, 'Төлөх').click()
  await expect(page.locator('.large')).toHaveText('850,000 ₮')
  await nav('Төлбөрүүд')
  await button(page, 'Төлбөр нэмэх').click()
  await amount.fill('15000')
  await title.fill('Жишээ төлбөр')
  await save()
  await expect(page.locator('.list-row').first()).toContainText('Жишээ төлбөр')
  await nav('Гүйлгээ')
  await page.getByLabel('Гүйлгээ хайх').fill('Жишээ урамшуулал')
  await button(page, 'Зарлага').click()
  await expect(page.locator('.entry')).toHaveCount(0)
  await button(page, 'Орлого').click()
  await expect(page.locator('.entry')).toHaveCount(1)
  console.log('✓ Inbox, bill payment and reversal, savings, partial loan payment and ledger filters')

  await nav('Мацаг')
  await button(page, 'Мацаг эхлүүлэх').click()
  await nav('Тойм')
  await expect(page.locator('.fasting-link')).toContainText('00:')
  await page.locator('.fasting-link').click()
  await button(page, 'Мацаг дуусгах').click()
  await expect(page.locator('.line')).toHaveCount(3)
  await nav('Үзэх жагсаалт')
  await button(page, 'Кино нэмэх').click()
  await title.fill('Шинэ кино')
  await save()
  await page.getByRole('checkbox', { name: 'Шинэ кино' }).click()
  await expect(page.getByRole('checkbox', { name: 'Шинэ кино' })).toBeChecked()
  await nav('Хэрэгслүүд')
  await button(page, 'Хуваарь идэвхгүй болгох').click()
  await page.locator('[name=reading]').fill('1300')
  await button(page, 'Заалт шинэчлэх').click()
  await expect(page.getByText('Сарын хэрэглээ · 170 кВт·ц')).toBeVisible()
  await nav('Тохиргоо')
  await button(page, 'Цайвар горим').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await nav('Тойм')
  await page.waitForSelector('.recharts-area-curve')
  await shot(page, 'light')
  await nav('Тохиргоо')
  await button(page, 'Бараан горим').click()
  await nav('Тойм')
  await page.waitForSelector('.recharts-area-curve')
  await page.reload()
  await page.waitForSelector('.recharts-area-curve')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await shot(page, 'dark')
  await nav('Тохиргоо')
  await button(page, 'Жишээ өгөгдлийг сэргээх').click()
  await button(dialog, 'Сэргээх').click()
  await expect(balance).toHaveText('4,286,500 ₮')
  await expect(page.locator('.donut strong')).toHaveText('64%')
  console.log('✓ Fasting, watchlist, utilities, dark appearance and full reset')

  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  monitor(phone)
  await phone.goto(base)
  await button(phone, 'Цэс нээх').tap()
  await link(phone.getByRole('dialog'), 'Тэмдэглэл').tap()
  await button(phone, 'Тэмдэглэл нэмэх').tap()
  await phone.locator('[name=name]').fill('Туршилтын тэмдэглэл')
  await button(phone, 'Хадгалах').tap()
  await phone.getByRole('checkbox', { name: 'Туршилтын тэмдэглэл' }).tap()
  await phone.reload()
  await expect(phone.getByRole('checkbox', { name: 'Туршилтын тэмдэглэл' })).toBeChecked()
  for (const width of [320, 390]) {
    await phone.setViewportSize({ width, height: 844 })
    for (const route of [
      'home',
      'ledger',
      'savings',
      'bills',
      'loans',
      'report',
      'notes',
      'fasting',
      'movies',
      'tools',
      'settings',
    ]) {
      await phone.goto(base + '/#' + route)
      await expect(phone.locator('.shell .nav-link[aria-current]')).toHaveAttribute('href', '#' + route)
      await expect(phone.locator('h1')).toBeVisible()
      await checkLayout(phone)
    }
  }
  await button(phone, 'Зарлага нэмэх').tap()
  await expect(phone.getByRole('dialog')).toBeVisible()
  await shot(phone, 'mobile-entry')
  await button(phone, 'Болих').tap()
  await expect(phone.getByRole('dialog')).toHaveCount(0)
  assert.deepEqual(failures, [])
  console.log(
    '✓ Touch navigation and notes, all 11 narrow screens, zero unexpected requests or browser warnings',
  )
} finally {
  await browser.close()
}
