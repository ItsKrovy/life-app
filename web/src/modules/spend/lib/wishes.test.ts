/**
 * Run: npx tsx src/modules/spend/lib/wishes.test.ts
 */
import type { Wish } from '../types'
import {
  adviseWish, createWish, normalizeWish, pickWishToTrack,
  sortWishesForTracking, wishesArePaused, wishTip,
} from './wishes'

function wish(name: string, amount: number): Wish {
  return {
    id: name,
    name,
    amount,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

const monitor = wish('2nd monitor', 400_000)
const leftover = 120_000
const remainingBalance = 2_000_000

const covered = adviseWish(monitor, { leftover: 450_000, dailyPlan: 80_000 })
const saving = adviseWish(monitor, { leftover, dailyPlan: 80_000 })
const empty = adviseWish(monitor, { leftover: 0, dailyPlan: 80_000 })
const fromBalanceWouldCover = leftover < monitor.amount && remainingBalance >= monitor.amount

const picked = pickWishToTrack(
  [wish('bike', 900_000), monitor, wish('cable', 50_000)],
  leftover,
)

const older = { ...wish('older cable', 50_000), createdAt: '2026-01-01T00:00:00.000Z' }
const important = { ...wish('important monitor', 900_000), createdAt: '2026-01-08T00:00:00.000Z', priority: true }
const goals = [older, important]
const multiplePriorities = [important, { ...monitor, priority: true }]

const checks = [
  ['newer priority beats older cheaper goal', pickWishToTrack(goals)?.id === important.id],
  ['priority beats a covered ordinary goal', pickWishToTrack(goals, 50_000)?.id === important.id],
  ['priority stays selected when fully funded', pickWishToTrack(goals, 1_000_000)?.id === important.id],
  ['clearing priority restores normal selection', pickWishToTrack([older, { ...important, priority: false }])?.id === older.id],
  ['multiple priority goals prefer cheapest', pickWishToTrack(multiplePriorities)?.id === monitor.id],
  ['equal price and priority prefer oldest', pickWishToTrack([
    important, { ...older, amount: important.amount, priority: true },
  ])?.id === older.id],
  ['bought priority is skipped', pickWishToTrack([older, { ...important, boughtAt: '2026-01-09' }])?.id === older.id],
  ['invalid priority goals are skipped', pickWishToTrack([older, { ...important, amount: 0 }, { ...important, name: ' ' }])?.id === older.id],
  ['empty wishlist has no tracked goal', pickWishToTrack([]) === null],
  ['priority list matches tracked order', sortWishesForTracking(goals)[0]?.id === important.id],
  ['sorting does not mutate saved order', goals[0].id === older.id],
  ['legacy goals default to no priority', normalizeWish(older)?.priority === false],
  ['priority survives normalization', normalizeWish(important)?.priority === true],
  ['cleared priority survives normalization', normalizeWish({ ...important, priority: false })?.priority === false],
  ['malformed priority is not enabled', normalizeWish({ ...important, priority: 'true' })?.priority === false],
  ['priority can be set on creation', createWish({ name: 'important', amount: 100, priority: true }).priority === true],
  ['new goals default to no priority', createWish({ name: 'ordinary', amount: 100 }).priority === false],
  ['outstanding loans still pause wishlist tracking', wishesArePaused([{
    id: 'loan', amount: 100, dueDate: '2026-01-10', note: '', createdAt: older.createdAt,
  }])],
  ['covers only when leftover >= price', covered.leftoverCovers === true],
  ['does not cover from leftover shortfall', saving.leftoverCovers === false],
  ['still needed is price minus leftover', saving.stillNeeded === 280_000],
  ['ignores remaining current balance', fromBalanceWouldCover && !saving.leftoverCovers],
  ['days to cover uses daily plan not remaining days', saving.daysToCover === 4],
  ['empty leftover does not cover', empty.leftoverCovers === false],
  ['empty leftover still needed is full price', empty.stillNeeded === 400_000],
  ['pick cheapest leftover can actually buy', picked?.name === 'cable'],
  [
    'cover tip names leftover and item',
    wishTip(covered, 'MNT').includes('covers') &&
      wishTip(covered, 'MNT').includes('2nd monitor'),
  ],
  [
    'saving tip names days still needed',
    wishTip(saving, 'MNT').includes('4 хоног') &&
      wishTip(saving, 'MNT').includes('280'),
  ],
  [
    'empty leftover tip names full price and days',
    wishTip(empty, 'MNT').includes('400') &&
      wishTip(empty, 'MNT').includes('5 хоног'),
  ],
] as const

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1
    console.error('FAIL', label)
  } else {
    console.log('ok  ', label)
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\n✅ Wishlist leftover funding checks passed')
