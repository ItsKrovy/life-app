/**
 * Run: npx tsx src/modules/spend/lib/savings.test.ts
 */
import { MIN_SAVE_AMOUNT } from '../types'
import {
  paydayKeep,
  planningAmount,
  savingsAmountFor,
  savingsNote,
  savingsReserve,
  spendableAmount,
} from './savings'

const keepCfg = { saveThisMonth: false, paydayKeep: 200_000 }

const checks: Array<[string, boolean]> = [
  ['flat 150k above amount', savingsAmountFor(2_400_000, 10, MIN_SAVE_AMOUNT) === 150_000],
  ['flat 150k below amount uses amount', savingsAmountFor(1_200_000, 10, MIN_SAVE_AMOUNT) === 150_000],
  ['flat 150k below balance uses balance', savingsAmountFor(100_000, 10, MIN_SAVE_AMOUNT) === 100_000],
  ['no floor uses flat min', savingsAmountFor(1_500_000, 10, 0) === 150_000],
  [
    'reserve uses stored min',
    savingsReserve(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: MIN_SAVE_AMOUNT,
    }) === 150_000,
  ],
  [
    'legacy cycle without min stays 15%',
    savingsReserve(1_500_000, { saveThisMonth: true, savePercent: 15 }) === 150_000,
  ],
  [
    'spendable after 150k floor',
    spendableAmount(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: MIN_SAVE_AMOUNT,
    }) === 1_050_000,
  ],
  [
    'note names the floor when it binds',
    savingsNote(10, { minAmount: MIN_SAVE_AMOUNT, amount: 150_000 }) ===
      'Send to savings (₮150,000 min)',
  ],
  [
    'note keeps percent when above the floor',
    savingsNote(10, { minAmount: MIN_SAVE_AMOUNT, amount: 240_000 }) ===
      'Send to savings (₮150,000 min)',
  ],
  ['payday keep ignores junk', paydayKeep({ paydayKeep: -1 }) === 0],
  [
    'spendable ignores payday keep (cash still on the account)',
    spendableAmount(1_000_000, keepCfg) === 1_000_000,
  ],
  [
    'planning subtracts payday keep',
    planningAmount(1_000_000, { paydayKeep: 200_000 }) === 800_000,
  ],
  [
    'planning cannot go negative',
    planningAmount(100_000, { paydayKeep: 200_000 }) === 0,
  ],
  [
    'planning stacks keep after the savings floor',
    planningAmount(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: MIN_SAVE_AMOUNT,
      paydayKeep: 200_000,
    }) === 850_000,
  ],
]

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
console.log('\n✅ Savings floor checks passed')
