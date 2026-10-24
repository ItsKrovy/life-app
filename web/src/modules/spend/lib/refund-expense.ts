import { canRefundExpense, isRefundedExpense, type AppData } from '../types'
import { resolveSelfTax, selfTaxOnAmount } from './selfTax'

/** Mark a full refund without predicting when its bank credit will arrive. */
export function setExpenseRefunded(
  data: AppData,
  id: string,
  refunded: boolean,
  now = new Date(),
): AppData {
  const existing = data.expenses.find((expense) => expense.id === id)
  if (!existing || !canRefundExpense(existing) || isRefundedExpense(existing) === refunded) return data

  const current = resolveSelfTax(data.selfTax)
  const reversedTax = refunded
    ? Math.min(current.accrued, selfTaxOnAmount(existing.taxedAmount ?? 0, current.rate))
    : existing.refundedTax ?? 0
  const patched = { ...existing }
  if (refunded) {
    patched.refundedAt = now.toISOString()
    patched.refundedTax = reversedTax
  } else {
    delete patched.refundedAt
    delete patched.refundedTax
  }

  return {
    ...data,
    expenses: data.expenses.map((expense) => expense.id === id ? patched : expense),
    selfTax: { ...current, accrued: current.accrued + (refunded ? -reversedTax : reversedTax) },
  }
}
