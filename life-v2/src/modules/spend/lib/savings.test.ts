/**
 * Run: npx tsx src/modules/spend/lib/savings.test.ts
 */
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
  ['10% of 2.4M', savingsAmountFor(2_400_000, 10) === 240_000],
  ['10% of 1.2M', savingsAmountFor(1_200_000, 10) === 120_000],
  ['10% of 100k', savingsAmountFor(100_000, 10) === 10_000],
  ['15% of 1.5M', savingsAmountFor(1_500_000, 15) === 225_000],
  ['percent cannot exceed the balance', savingsAmountFor(50_000, 200) === 50_000],
  [
    'stored floor is ignored',
    savingsReserve(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: 150_000,
    }) === 120_000,
  ],
  [
    'legacy cycle without a floor stays on its percent',
    savingsReserve(1_500_000, { saveThisMonth: true, savePercent: 15 }) === 225_000,
  ],
  [
    'spendable after 10%',
    spendableAmount(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: 150_000,
    }) === 1_080_000,
  ],
  ['note names the percent', savingsNote(10) === 'Send to savings (10%)'],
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
    'planning stacks keep after the percent',
    planningAmount(1_200_000, {
      saveThisMonth: true,
      savePercent: 10,
      saveMinAmount: 150_000,
      paydayKeep: 200_000,
    }) === 880_000,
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
console.log('\n✅ Savings percent checks passed')
