import type { AppData, Expense } from '../types'
import { isLoanPaymentExpense, isRecoveryIncome, isReservedExpense, isSavingsExpense, isSelfTaxExpense } from '../types'
import { lifetimeExpenses } from './archive'

export function canFlagBet(e: Expense): boolean {
  return !e.refundedAt && !e.billOccurrenceId && !isSavingsExpense(e) &&
    !isSelfTaxExpense(e) && !isReservedExpense(e) && !isLoanPaymentExpense(e) && !isRecoveryIncome(e)
}

export function setBet(data: AppData, id: string, odds: number, status: 'pending' | 'won' | 'lost', now = new Date()): AppData {
  if (!Number.isFinite(odds) || odds <= 1) throw new Error('1.61 гэх мэт 1-ээс их арваннэгдүгээр тооны магадлалыг оруулна уу.')
  const existing = lifetimeExpenses(data).find((e) => e.id === id)
  if (!existing || !canFlagBet(existing)) throw new Error('Энэ зардлыг бооцоо гэж тэмдэглэж болохгүй.')
  if (!Number.isFinite(existing.amount * odds)) throw new Error('Бодлогын өгөөж хэт их байна.')
  const patch = (e: Expense): Expense => e.id === id
    ? { ...e, bet: { odds, status, updatedAt: now.toISOString() } } : e
  return { ...data, expenses: data.expenses.map(patch),
    archives: data.archives.map((a) => ({ ...a, expenses: a.expenses.map(patch) })) }
}

export function removeBet(data: AppData, id: string): AppData {
  const patch = (e: Expense): Expense => e.id === id ? { ...e, bet: undefined } : e
  return { ...data, expenses: data.expenses.map(patch),
    archives: data.archives.map((a) => ({ ...a, expenses: a.expenses.map(patch) })) }
}

export function betSummary(data: AppData) {
  const bets = lifetimeExpenses(data).filter((e) => e.bet)
  const won = bets.filter((e) => e.bet!.status === 'won')
  const lost = bets.filter((e) => e.bet!.status === 'lost')
  const pending = bets.filter((e) => e.bet!.status === 'pending')
  const total = (rows: Expense[]) => rows.reduce((s, e) => s + e.amount, 0)
  const expectedReturns = won.reduce((s, e) => s + Math.round(e.amount * e.bet!.odds * 100) / 100, 0)
  const profit = expectedReturns - total(won)
  const losses = total(lost)
  return { bets, pending, wins: won.length, lossesCount: lost.length,
    winRate: won.length + lost.length ? won.length / (won.length + lost.length) * 100 : null,
    staked: total(bets), atRisk: total(pending), expectedReturns, profit, losses, net: profit - losses }
}
