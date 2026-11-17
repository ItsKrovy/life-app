/**
 * Run: npx tsx src/modules/spend/lib/achievements.test.ts
 */
import { createDefaultAppData, type AppData, type Expense } from '../types'
import { evaluateAchievements } from './achievements'

const now = new Date('2026-08-10T12:00:00.000Z')

function expense(
  partial: Partial<Expense> & Pick<Expense, 'id' | 'amount' | 'date'>,
): Expense {
  return {
    category: 'food',
    note: 'item',
    createdAt: `${partial.date}T12:00:00.000Z`,
    ...partial,
  }
}

function cycleData(overrides: Partial<AppData> = {}): AppData {
  const base = createDefaultAppData()
  return {
    ...base,
    ...overrides,
    budget: {
      dailyLimit: 50_000,
      updatedAt: '2026-08-01T00:00:00.000Z',
      ...overrides.budget,
    },
    revenue: {
      payday: 22,
      entries: [
        {
          id: 'rev-1',
          amount: 2_000_000,
          receivedOn: '2026-08-01',
          createdAt: '2026-08-01T00:00:00.000Z',
        },
      ],
      endDate: '2026-08-22',
      spendFrom: '2026-08-01',
      setupMode: 'balance',
      ...overrides.revenue,
    },
  }
}

function earnedIds(data: AppData): Set<string> {
  return new Set(
    evaluateAchievements(data, now)
      .filter((a) => a.earned)
      .map((a) => a.id),
  )
}

const empty = evaluateAchievements(createDefaultAppData(), now)
const catalog = evaluateAchievements(cycleData(), now)
const ids = catalog.map((a) => a.id)

const under = earnedIds(
  cycleData({
    expenses: [
      expense({ id: 'e1', amount: 20_000, date: '2026-08-10' }),
    ],
  }),
)

const overThenZero = earnedIds(
  cycleData({
    expenses: [
      expense({ id: 'over', amount: 80_000, date: '2026-08-08' }),
      expense({ id: 'ok', amount: 10_000, date: '2026-08-10' }),
    ],
  }),
)

const notes = Array.from({ length: 15 }, (_, i) =>
  expense({
    id: `n${i}`,
    amount: 1_000,
    date: '2026-08-10',
    note: `note ${i}`,
  }),
)
const detail = earnedIds(cycleData({ expenses: notes }))

const wishWait = earnedIds(
  cycleData({
    expenses: [expense({ id: 'e1', amount: 10_000, date: '2026-08-10' })],
    wishes: [
      {
        id: 'w1',
        name: 'Headphones',
        amount: 80_000,
        createdAt: '2026-07-01T00:00:00.000Z',
        boughtAt: '2026-08-01T00:00:00.000Z',
      },
    ],
  }),
)

const checks: Array<[string, boolean]> = [
  ['catalog has 127', empty.length === 127],
  ['ids are unique', new Set(ids).size === 127],
  ['empty is fully locked', empty.every((a) => !a.earned)],
  ['under the line', under.has('under-the-line')],
  ['on the books', under.has('on-the-books')],
  ['quiet day from zero calendar days', under.has('quiet-day')],
  ['limit mindset', under.has('limit-mindset')],
  ['cycle pioneer', under.has('cycle-pioneer')],
  ['quick reset after overspend', overThenZero.has('quick-reset')],
  ['detail oriented at 15 notes', detail.has('detail-oriented')],
  ['triple log at 15 same-day items', detail.has('triple-log')],
  ['super logger under limit', detail.has('super-logger')],
  ['wishlist created + got it', wishWait.has('wishlist-created') && wishWait.has('got-it')],
  ['first patience after 7 days', wishWait.has('first-patience')],
  ['delayed gratification after 30 days', wishWait.has('delayed-gratification')],
  ['wisdom purchase stays locked without deletes', !wishWait.has('wisdom-purchase')],
  ['secret titles exist', ids.includes('perfect-storm') && ids.includes('financial-zen')],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1
    console.error('FAIL', label, {
      under: [...under],
      overThenZero: [...overThenZero],
      detailHas: [...detail].slice(0, 20),
      wishWait: [...wishWait],
    })
  } else {
    console.log('ok  ', label)
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\n✅ achievement checks passed')
