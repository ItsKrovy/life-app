import { isRecoveryIncome, type AppData, type Expense } from '../types'

/** Mark actual bank income as a spending credit without adding cash a second time. */
export function setIncomeRecovered(data: AppData, transactionId: string, recovered: boolean, now = new Date()): AppData {
  const transaction = data.bankTransactions?.find((row) => row.id === transactionId && row.direction === 'income')
  if (!transaction) return data
  if (recovered && data.bankRefundLinks?.some(link => link.creditId === transactionId)) return data
  // Closed cycles retain their own recovery marks; a receipt can never be credited twice.
  if (data.archives.some((archive) => archive.expenses.some((e) => isRecoveryIncome(e) && e.smsKey === transactionId))) return data
  const existing = data.expenses.find((e) => isRecoveryIncome(e) && e.smsKey === transactionId)
  if (Boolean(existing) === recovered) return data
  if (!recovered) return { ...data, expenses: data.expenses.filter((e) => e !== existing) }
  const credit: Expense = {
    id: `recovery:${transaction.id}`, kind: 'recovery', amount: transaction.amount,
    category: 'other', note: transaction.note, date: transaction.date,
    createdAt: transaction.occurredAt, smsKey: transaction.id, recoveredAt: now.toISOString(),
  }
  return { ...data, expenses: [credit, ...data.expenses] }
}
