/**
 * Run: npx tsx src/modules/spend/lib/lifetime.test.ts
 */
import { createDefaultAppData, type AppData, type Expense } from '../types'
import { lifetimeSummary } from './lifetime'

const now = new Date('2026-08-10T12:00:00.000Z')

function expense(partial: Partial<Expense> & Pick<Expense, 'id' | 'amount' | 'date'>): Expense {
  return {
    category: 'food',
    note: 'item',
    createdAt: `${partial.date}T12:00:00.000Z`,
    ...partial,
  }
}

const data: AppData = {
  ...createDefaultAppData(),
  expenses: [
    expense({ id: 'live-1', amount: 20_000, date: '2026-08-10', note: 'coffee' }),
    expense({
      id: 'live-sav',
      amount: 150_000,
      date: '2026-08-01',
      category: 'savings',
      kind: 'savings',
      note: 'Send to savings',
    }),
  ],
  revenue: {
    payday: 22,
    entries: [
      {
        id: 'rev-live',
        amount: 2_000_000,
        receivedOn: '2026-08-01',
        createdAt: '2026-08-01T00:00:00.000Z',
      },
    ],
    endDate: '2026-08-22',
    spendFrom: '2026-08-01',
    setupMode: 'balance',
  },
  wishes: [
    {
      id: 'wish-1',
      name: 'Monitor',
      amount: 400_000,
      createdAt: '2026-07-01T00:00:00.000Z',
      boughtAt: '2026-07-20T00:00:00.000Z',
    },
  ],
  archives: [
    {
      id: 'arch-1',
      archivedAt: '2026-08-01T00:00:00.000Z',
      expenses: [
        expense({ id: 'old-hi', amount: 80_000, date: '2026-07-05', note: 'groceries' }),
        expense({ id: 'old-lo', amount: 5_000, date: '2026-07-06', note: 'bus', category: 'transport' }),
        expense({
          id: 'old-tax',
          amount: 12_000,
          date: '2026-07-01',
          category: 'self_tax',
          kind: 'self_tax',
        }),
        expense({
          id: 'old-sav',
          amount: 240_000,
          date: '2026-07-01',
          category: 'savings',
          kind: 'savings',
        }),
      ],
      revenue: {
        payday: 22,
        entries: [
          {
            id: 'rev-old',
            amount: 2_400_000,
            receivedOn: '2026-07-01',
            createdAt: '2026-07-01T00:00:00.000Z',
          },
        ],
        endDate: '2026-07-31',
        spendFrom: '2026-07-01',
        setupMode: 'balance',
        saveThisMonth: true,
        savePercent: 10,
      },
      loans: [],
      selfTax: { accrued: 0, rate: 10 },
      budget: { dailyLimit: 80_000, updatedAt: '2026-07-01T00:00:00.000Z' },
    },
  ],
}

const summary = lifetimeSummary(data, now)
const empty = lifetimeSummary(createDefaultAppData(), now)
const earned = new Set(summary.achievements.filter((a) => a.earned).map((a) => a.id))

const checks: Array<[string, boolean]> = [
  ['total spend is live + archived spending', summary.totalSpend === 105_000],
  ['highest spend is 80k groceries', summary.highestSpend?.id === 'old-hi'],
  ['lowest spend is 5k bus', summary.lowestSpend?.id === 'old-lo'],
  ['zero days include quiet calendar days', summary.zeroDays > 0],
  ['biggest savings is 240k', summary.biggestSavings?.amount === 240_000],
  ['total saved is both transfers', summary.totalSaved === 390_000],
  ['biggest self-tax is 12k', summary.biggestSelfTax?.amount === 12_000],
  ['total salary is both starting balances', summary.totalSalary === 4_400_000],
  ['closed one cycle', summary.cyclesCompleted === 1],
  ['on-the-books earned', earned.has('on-the-books')],
  ['quiet-day earned', earned.has('quiet-day')],
  ['cycle-closed earned', earned.has('cycle-closed')],
  ['sent-to-savings earned', earned.has('sent-to-savings')],
  ['tax-collector retired', !summary.achievements.some(a => a.id === 'tax-collector')],
  ['got-it earned', earned.has('got-it')],
  ['million parked not earned yet', !earned.has('million-parked')],
  ['catalog has 127 achievements', summary.achievements.length === 127],
  ['empty summary has no spend', empty.totalSpend === 0 && empty.spendCount === 0],
  ['empty achievements are locked', empty.achievements.every((a) => !a.earned)],
]

let failed = 0
for (const [label, ok] of checks) {
  if (!ok) {
    failed += 1
    console.error('FAIL', label, {
      totalSpend: summary.totalSpend,
      highest: summary.highestSpend?.id,
      lowest: summary.lowestSpend?.id,
      zeroDays: summary.zeroDays,
      saved: summary.totalSaved,
      salary: summary.totalSalary,
      earned: [...earned],
    })
  } else {
    console.log('ok  ', label)
  }
}

if (failed) {
  console.error(`\n${failed} check(s) failed`)
  process.exit(1)
}
console.log('\n✅ lifetime summary checks passed')
