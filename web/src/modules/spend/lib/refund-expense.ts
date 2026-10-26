import { format } from 'date-fns'
import { canRefundExpense, isRefundedExpense, type AppData } from '../types'
import { reconfigureLimitsFromRemaining } from './apply-expense'
import { resolveSelfTax, selfTaxOnAmount } from './selfTax'

/** Legacy mark / undo. New cash receipts must use recordExpenseRefund. */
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
    delete patched.refundAmount
    delete patched.refundReceivedOn
    delete patched.refundUpdatedAt
  }

  const next: AppData = {
    ...data,
    expenses: data.expenses.map((expense) => expense.id === id ? patched : expense),
    selfTax: { ...current, accrued: current.accrued + (refunded ? -reversedTax : reversedTax) },
  }
  return !refunded && existing.refundAmount != null ? reconfigureLimitsFromRemaining(next, now) : next
}

/** Record the cash actually received; changing an amount applies only its delta. */
export function recordExpenseRefund(data: AppData, id: string, receivedAmount: number, now = new Date()): AppData {
  const amount = Math.round(receivedAmount * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a refund amount greater than zero.')
  const existing = data.expenses.find((expense) => expense.id === id)
  if (!existing || !canRefundExpense(existing)) return data
  if (isRefundedExpense(existing) && existing.refundAmount === amount && existing.refundReceivedOn) return data
  const marked = setExpenseRefunded(data, id, true, now)
  const next: AppData = {
    ...marked,
    expenses: marked.expenses.map((expense) => expense.id === id ? {
      ...expense,
      refundAmount: amount,
      refundReceivedOn: existing.refundReceivedOn ?? format(now, 'yyyy-MM-dd'),
      refundUpdatedAt: now.toISOString(),
    } : expense),
  }
  return reconfigureLimitsFromRemaining(next, now)
}
