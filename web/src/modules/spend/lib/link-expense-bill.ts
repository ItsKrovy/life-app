import { billAmount, daysUntil, occurrenceId, unpaidSchedules } from '@/modules/subscriptions/lib/calc'
import { servicePeriod } from '@/modules/subscriptions/lib/period'
import type { Bill, SubscriptionsData } from '@/modules/subscriptions/lib/types'
import { isSavingsExpense, isSelfTaxExpense, type AppData, type Expense } from '../types'
import { applySelfTaxOnUpdate, resolveSelfTax } from './selfTax'

export function suggestedExpenseBills(data: SubscriptionsData, amount: number, date: string): Bill[] {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(Date.parse(date))) return []
  return unpaidSchedules(data).filter((bill) => Math.abs(billAmount(bill) - amount) <= 1000)
    .sort((a, b) => {
      const rank = (bill: Bill) => {
        const period = servicePeriod(bill)
        return period && date >= period.start && date <= period.end ? 0 : Math.abs(daysUntil(bill.nextDue, date))
      }
      return rank(a) - rank(b) || Math.abs(billAmount(a) - amount) - Math.abs(billAmount(b) - amount) || a.id.localeCompare(b.id)
    })
}

/** Link the selected row itself, preserving its bank identity and cash balance. */
export function linkExpenseToBill(
  data: AppData,
  input: Pick<Expense, 'id' | 'amount' | 'category' | 'note' | 'date'>,
  bill: Bill,
): AppData {
  const existing = data.expenses.find((expense) => expense.id === input.id)
  const occurrence = occurrenceId(bill.id, bill.nextDue)
  if (!existing || existing.bet || existing.kind === 'recovery' || existing.refundedAt || existing.billOccurrenceId || isSavingsExpense(existing) || isSelfTaxExpense(existing)
    || data.expenses.some((expense) => expense.billOccurrenceId === occurrence)) {
    throw new Error('This expense or bill is already linked or cannot be linked.')
  }
  const patched: Expense = { ...existing, ...input, note: input.note.trim(), category: 'bills',
    billLinkedExpense: true, kind: bill.essential ? 'reserved' : 'spend', billId: bill.id, billOccurrenceId: occurrence }
  const { selfTax, taxedAmount } = applySelfTaxOnUpdate(resolveSelfTax(data.selfTax), existing, input.amount, patched)
  return { ...data, selfTax, expenses: data.expenses.map((expense) => expense.id === input.id ? { ...patched, taxedAmount } : expense) }
}
