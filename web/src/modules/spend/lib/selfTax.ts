import {
  DEFAULT_SELF_TAX_RATE,
  isSavingsExpense,
  isSelfTaxExpense,
  isLoanPaymentExpense,
  isRefundedExpense,
  isRecoveryIncome,
  type Expense,
  type RevenueEntry,
  type SelfTax,
} from '../types'

export function selfTaxPaidNote(): string {
  return 'Self-tax paid to savings'
}

export function resolveSelfTax(raw?: Partial<SelfTax> | null): SelfTax {
  const accrued =
    typeof raw?.accrued === 'number' && raw.accrued > 0
      ? Math.round(raw.accrued)
      : 0
  return { accrued, rate: DEFAULT_SELF_TAX_RATE }
}

export function selfTaxOnAmount(
  amount: number,
  rate = DEFAULT_SELF_TAX_RATE,
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return Math.round(amount * (rate / 100))
}

export function isTaxableExpense(
  e: Pick<Expense, 'kind' | 'category' | 'refundedAt'>,
): boolean {
  return !isRecoveryIncome(e) && !isRefundedExpense(e) && !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e) && e.kind !== 'reserved'
}

export function collectSelfTax(current: SelfTax, amount: number): SelfTax {
  const tax = selfTaxOnAmount(amount, current.rate)
  if (tax <= 0) return current
  return { ...current, accrued: current.accrued + tax }
}

export function applySelfTaxOnUpdate(
  current: SelfTax,
  existing: Expense,
  nextAmount: number,
  nextMeta: Pick<Expense, 'kind' | 'category' | 'refundedAt'>,
): { selfTax: SelfTax; taxedAmount?: number } {
  if (existing.taxedAmount == null) {
    return { selfTax: current, taxedAmount: undefined }
  }
  const stillTaxable = isTaxableExpense(nextMeta)
  const oldTax = isTaxableExpense(existing) ? selfTaxOnAmount(existing.taxedAmount, current.rate) : 0
  const newTax = stillTaxable ? selfTaxOnAmount(nextAmount, current.rate) : 0
  return {
    selfTax: {
      ...current,
      accrued: Math.max(0, current.accrued + newTax - oldTax),
    },
    taxedAmount: isTaxableExpense({ ...nextMeta, refundedAt: undefined }) ? nextAmount : undefined,
  }
}

export function applySelfTaxOnDelete(
  current: SelfTax,
  removed: Expense,
  reverse = true,
): SelfTax {
  if (!reverse) return current
  if (removed.taxedAmount == null || !isTaxableExpense(removed)) return current
  const tax = selfTaxOnAmount(removed.taxedAmount, current.rate)
  if (tax <= 0) return current
  if (current.accrued >= tax) {
    return {
      ...current,
      accrued: current.accrued - tax,
    }
  }
  return {
    ...current,
    accrued: current.accrued + tax,
  }
}

/**
 * Keep at most one cycle-start self-tax transfer per live revenue entry.
 * Mid-cycle self-tax payments (no revenueEntryId) are left alone.
 */
export function upsertCycleSelfTax(
  expenses: Expense[],
  entries: RevenueEntry[],
  entry: RevenueEntry,
  pay: boolean,
  amount: number,
  opts?: { reuseId?: string },
): Expense[] {
  const liveIds = new Set(entries.map((e) => e.id))
  const cleaned = expenses.filter((e) => {
    if (!isSelfTaxExpense(e) || !e.revenueEntryId) return true
    if (!liveIds.has(e.revenueEntryId)) return false
    if (e.revenueEntryId === entry.id) return false
    if (opts?.reuseId && e.id === opts.reuseId) return false
    return true
  })
  if (!pay) return cleaned
  const rounded = Math.round(amount)
  if (!Number.isFinite(rounded) || rounded <= 0) return cleaned

  const row: Expense = {
    id: opts?.reuseId ?? crypto.randomUUID(),
    amount: rounded,
    category: 'self_tax',
    kind: 'self_tax',
    note: selfTaxPaidNote(),
    date: entry.receivedOn,
    createdAt: new Date().toISOString(),
    revenueEntryId: entry.id,
  }
  return [row, ...cleaned]
}
