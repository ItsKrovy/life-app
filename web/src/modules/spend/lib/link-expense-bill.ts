import { billAmount, daysUntil, occurrenceId, paymentSchedules } from '@/modules/subscriptions/lib/calc'
import { hourlyOccurrenceId } from '@/modules/subscriptions/lib/hourly'
import { servicePeriod } from '@/modules/subscriptions/lib/period'
import { validDate, type Bill, type SubscriptionsData } from '@/modules/subscriptions/lib/types'
import { canEditExpenseCategory } from './categories'
import { withExpenseSource } from './apply-expense'
import { isSavingsExpense, isSelfTaxExpense, type AppData, type Expense } from '../types'

export function suggestedExpenseBills(data: SubscriptionsData, amount: number, date: string): Bill[] {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(Date.parse(date))) return []
  return paymentSchedules(data).filter((bill) => Math.abs(billAmount(bill) - amount) <= 1000)
    .sort((a, b) => {
      const rank = (bill: Bill) => {
        const period = servicePeriod(bill)
        return period && date >= period.start && date <= period.end ? 0 : Math.abs(daysUntil(bill.nextDue, date))
      }
      return rank(a) - rank(b) || Math.abs(billAmount(a) - amount) - Math.abs(billAmount(b) - amount) || a.id.localeCompare(b.id)
    })
}

export function isBillLinkableExpense(expense: Expense) {
  return canEditExpenseCategory(expense) && !expense.refundedAt && !expense.billLinkedExpense
    && !expense.financeAllocation && !expense.revenueEntryId
    && Number.isFinite(expense.amount) && expense.amount > 0 && validDate(expense.date)
}

export function billExpenseFields(bill: Bill, expenseId: string) {
  return { category: 'bills', billLinkedExpense: true, kind: bill.essential ? 'reserved' : 'spend',
    billId: bill.id, billOccurrenceId: bill.frequency === 'hourly'
      ? hourlyOccurrenceId(bill.id, expenseId) : occurrenceId(bill.id, bill.nextDue) } as const
}

/** Link the selected row itself, preserving its bank identity and cash balance. */
export function linkExpenseToBill(
  data: AppData,
  input: Pick<Expense, 'id' | 'amount' | 'category' | 'note' | 'date' | 'differentSource'>,
  bill: Bill,
): AppData {
  const existing = data.expenses.find((expense) => expense.id === input.id)
  const fields = billExpenseFields(bill, input.id)
  if (!existing || existing.bet || existing.kind === 'recovery' || existing.refundedAt || existing.billOccurrenceId || isSavingsExpense(existing) || isSelfTaxExpense(existing)
    || data.expenses.some((expense) => expense.billOccurrenceId === fields.billOccurrenceId)) {
    throw new Error('Энэ зардал эсвэл төлбөр аль хэдийн холбогдсон эсвэл холбож чадахгүй байна.')
  }
  const source = withExpenseSource(existing, input.differentSource)
  const patched: Expense = bill.frequency === 'hourly' ? { ...source, ...fields }
    : { ...source, amount: input.amount, date: input.date, note: input.note.trim(), ...fields }
  return { ...data, expenses: data.expenses.map((expense) => expense.id === input.id ? patched : expense) }
}
