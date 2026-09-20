/**
 * Run: npx tsx src/modules/spend/lib/wishes.test.ts
 */
import type { Wish } from '../types'
import { adviseWish, pickWishToTrack, wishTip } from './wishes'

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

const checks = [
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
    wishTip(saving, 'MNT').includes('4 days') &&
      wishTip(saving, 'MNT').includes('280'),
  ],
  [
    'empty leftover tip names full price and days',
    wishTip(empty, 'MNT').includes('400') &&
      wishTip(empty, 'MNT').includes('5 days'),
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
