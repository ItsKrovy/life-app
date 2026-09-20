import {
  DEFAULT_SAVE_PERCENT,
  MIN_SAVE_AMOUNT,
  isSavingsExpense,
  type Expense,
  type RevenueConfig,
  type RevenueEntry,
} from '../types'

export function resolveSavePercent(
  config: Pick<RevenueConfig, 'savePercent'> | undefined,
): number {
  const n = config?.savePercent
  if (typeof n === 'number' && n > 0 && n < 100) return n
  return DEFAULT_SAVE_PERCENT
}

/** 0 on older cycles (percent only). New cycles persist MIN_SAVE_AMOUNT. */
export function resolveSaveMinAmount(
  config: Pick<RevenueConfig, 'saveMinAmount'> | undefined,
): number {
  const n = config?.saveMinAmount
  if (typeof n === 'number' && Number.isFinite(n) && n >= 0) return Math.round(n)
  return 0
}

export function savingsAmountFor(
  amount: number,
  _percent: number,
  minAmount = 0,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0
  const rounded = Math.round(amount)
  const floor = minAmount > 0 ? Math.round(minAmount) : MIN_SAVE_AMOUNT
  return Math.min(rounded, floor)
}

export function savingsReserve(
  amount: number,
  config: Pick<RevenueConfig, 'saveThisMonth' | 'savePercent' | 'saveMinAmount'> | undefined,
): number {
  if (!config?.saveThisMonth) return 0
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return savingsAmountFor(
    amount,
    resolveSavePercent(config),
    resolveSaveMinAmount(config),
  )
}

export function selfTaxDeducted(
  config: Pick<RevenueConfig, 'selfTaxDeducted'> | undefined,
): number {
  const n = config?.selfTaxDeducted
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return 0
  return Math.round(n)
}

export function paydayKeep(
  config: Pick<RevenueConfig, 'paydayKeep'> | undefined,
): number {
  const n = config?.paydayKeep
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return 0
  return Math.round(n)
}

/** Spend already taken out of the planning pot before this window. */
export function absorbedSpend(
  config: Pick<RevenueConfig, 'absorbedSpend'> | undefined,
): number {
  const n = config?.absorbedSpend
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return 0
  return Math.round(n)
}

export function spendableAmount(
  amount: number,
  config:
    | Pick<
        RevenueConfig,
        'saveThisMonth' | 'savePercent' | 'saveMinAmount' | 'selfTaxDeducted'
      >
    | undefined,
): number {
  return Math.max(
    0,
    amount - savingsReserve(amount, config) - selfTaxDeducted(config),
  )
}

/**
 * Cash the daily plan may use: spendable minus payday keep.
 * Bank SMS still matches `spendableAmount` (the keep stays on the account).
 */
export function planningAmount(
  amount: number,
  config:
    | Pick<
        RevenueConfig,
        | 'saveThisMonth'
        | 'savePercent'
        | 'saveMinAmount'
        | 'selfTaxDeducted'
        | 'paydayKeep'
      >
    | undefined,
): number {
  return Math.max(0, spendableAmount(amount, config) - paydayKeep(config))
}

export function savingsNote(
  _percent: number,
  opts?: { minAmount?: number; amount?: number },
): string {
  const minAmount = opts?.minAmount ?? 0
  if (minAmount > 0) {
    if (opts?.amount != null && opts.amount <= minAmount) {
      return `Send to savings (₮${minAmount.toLocaleString('en-US')} min)`
    }
    return `Send to savings (₮${minAmount.toLocaleString('en-US')} min)`
  }
  return `Send to savings`
}

/**
 * Keep at most one savings transfer per live revenue entry.
 * Orphan rows (entry deleted / replaced on the same date) are dropped.
 */
export function upsertCycleSavings(
  expenses: Expense[],
  entries: RevenueEntry[],
  entry: RevenueEntry,
  saveThisMonth: boolean,
  percent: number,
  opts?: { reuseId?: string; minAmount?: number },
): Expense[] {
  const liveIds = new Set(entries.map((e) => e.id))
  const cleaned = expenses.filter((e) => {
    if (!isSavingsExpense(e)) return true
    if (e.revenueEntryId && !liveIds.has(e.revenueEntryId)) return false
    if (e.revenueEntryId === entry.id) return false
    if (opts?.reuseId && e.id === opts.reuseId) return false
    return true
  })
  if (!saveThisMonth) return cleaned

  const minAmount = opts?.minAmount ?? 0
  const amount = savingsAmountFor(entry.amount, percent, minAmount)
  if (amount <= 0) return cleaned

  const row: Expense = {
    id: opts?.reuseId ?? crypto.randomUUID(),
    amount,
    category: 'savings',
    kind: 'savings',
    note: savingsNote(percent, { minAmount, amount }),
    date: entry.receivedOn,
    createdAt: new Date().toISOString(),
    revenueEntryId: entry.id,
  }
  return [row, ...cleaned]
}
