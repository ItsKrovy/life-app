import type { AppData, Expense } from '../types'
import {
  reconfigureLimitsFromRemaining,
  retargetStartBalance,
} from './apply-expense'
import { survivalSnapshot } from './revenue'
import { applySelfTaxOnUpdate, resolveSelfTax } from './selfTax'

/**
 * Keep a mistaken spend in history while excluding it from spending totals.
 * Also reverse its accrued self-tax and refresh an active cycle's daily limit.
 */
export function markExpenseAsSavings(
  data: AppData,
  id: string,
  now = new Date(),
): AppData {
  const existing = data.expenses.find((expense) => expense.id === id)
  if (
    !existing ||
    existing.bet ||
    existing.kind === 'recovery' ||
    existing.refundedAt ||
    existing.kind === 'self_tax' ||
    existing.category === 'self_tax' ||
    existing.kind === 'savings' ||
    existing.category === 'savings'
  ) {
    return data
  }

  // A savings transfer left the spending account just like a purchase did.
  // Preserve the current cash figure while changing only its classification.
  const remainingBefore = survivalSnapshot(
    data.revenue,
    data.expenses,
    now,
  ).remaining

  const patched: Expense = {
    ...existing,
    category: 'savings',
    kind: 'savings',
    // A corrected bank transfer is not the automatic cycle reservation.
    revenueEntryId: undefined,
  }
  const { selfTax, taxedAmount } = applySelfTaxOnUpdate(
    resolveSelfTax(data.selfTax),
    existing,
    existing.amount,
    patched,
  )
  const expenses = data.expenses.map((expense) =>
    expense.id === id ? { ...patched, taxedAmount } : expense,
  )

  const retargeted = retargetStartBalance(
    { ...data, expenses, selfTax },
    remainingBefore,
    now,
  )
  return reconfigureLimitsFromRemaining(retargeted, now)
}
