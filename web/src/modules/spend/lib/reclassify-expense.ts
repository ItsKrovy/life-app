import type { AppData, Expense } from '../types'
import {
  reconfigureLimitsFromRemaining,
  retargetStartBalance,
} from './apply-expense'
import { survivalSnapshot } from './revenue'

/**
 * Keep a mistaken spend in history while excluding it from spending totals.
 * Refresh an active cycle's daily limit.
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
    { ...data.revenue, paydayKeep: 0 },
    data.expenses,
    now,
    data,
  ).remaining

  const patched: Expense = {
    ...existing,
    category: 'savings',
    kind: 'savings',
    taxedAmount: undefined,
    // A corrected bank transfer is not the automatic cycle reservation.
    revenueEntryId: undefined,
  }
  const expenses = data.expenses.map((expense) =>
    expense.id === id ? patched : expense,
  )

  const retargeted = retargetStartBalance(
    { ...data, expenses },
    remainingBefore,
    now,
  )
  return reconfigureLimitsFromRemaining(retargeted, now)
}
