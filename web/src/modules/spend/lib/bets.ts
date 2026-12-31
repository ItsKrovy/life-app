import { endOfMonth, endOfWeek, endOfYear, format, startOfMonth, startOfWeek, startOfYear } from 'date-fns'
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE, nowInTimeZone } from '@/lib/timezone'
import {
  isLoanPaymentExpense, isRecoveryIncome, isReservedExpense, isSavingsExpense, isSelfTaxExpense,
  type AppData, type BankTransaction, type BetSession, type BetStatus, type Expense, type ExpenseBet,
} from '../types'
import { lifetimeExpenses } from './archive'
import { compareBankTransactions } from './bank-ledger'
import { setIncomeBetFlag } from './income-bet'

export type BetWorkflow = {
  sessions: BetSession[]
  phase: 'outcome' | 'decision' | 'withdrawal' | 'concluded'
  available: number
  withdrawalTransactionId?: string
}

export type BetPeriod = 'all' | 'week' | 'month' | 'year'

const RECENT_INCOME_LIMIT = 12

function cents(amount: number): number {
  return Math.round(amount * 100)
}

function positiveMoney(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isSafeInteger(cents(amount)) && cents(amount) > 0
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function validBetSession(session: BetSession, isCurrent: boolean): boolean {
  if (!session || typeof session.id !== 'string' || !session.id ||
    !positiveMoney(session.stake) || !validTimestamp(session.createdAt)) return false
  if (session.status === 'pending') return isCurrent
  if (!validTimestamp(session.settledAt)) return false
  return session.status === 'lost' || (session.status === 'won' && positiveMoney(session.payout))
}

export function normalizeExpenseBet(expense: Expense): ExpenseBet | undefined {
  const bet = expense.bet
  if (!bet || !Number.isFinite(bet.odds) || bet.odds <= 1 ||
    !['pending', 'won', 'lost'].includes(bet.status) || !validTimestamp(bet.updatedAt)) return undefined

  const { odds, status, updatedAt, workflow } = bet
  const legacy = { odds, status, updatedAt }
  const sessions = workflow?.sessions
  if (!Array.isArray(sessions) || sessions[0]?.id !== expense.id || sessions[0].status !== status ||
    !sessions.every((session, index) => validBetSession(session, index === sessions.length - 1))) return legacy
  if (new Set(sessions.map((session) => session.id)).size !== sessions.length) return legacy

  const withdrawalRequestedAt = validTimestamp(workflow?.withdrawalRequestedAt) && sessions.at(-1)?.status !== 'pending'
    ? workflow.withdrawalRequestedAt : undefined
  const withdrawalTransactionId = withdrawalRequestedAt && typeof workflow?.withdrawalTransactionId === 'string'
    ? workflow.withdrawalTransactionId : undefined
  const withdrawalConfirmedAt = withdrawalTransactionId && validTimestamp(workflow?.withdrawalConfirmedAt)
    ? workflow.withdrawalConfirmedAt : undefined
  return {
    ...legacy,
    workflow: {
      sessions: sessions.map(({ id, stake, status, payout, createdAt, settledAt }) => ({
        id, stake, status, createdAt,
        ...(status === 'won' ? { payout } : {}),
        ...(status !== 'pending' ? { settledAt } : {}),
      })),
      ...(withdrawalRequestedAt ? { withdrawalRequestedAt } : {}),
      ...(withdrawalTransactionId ? { withdrawalTransactionId } : {}),
      ...(withdrawalConfirmedAt ? { withdrawalConfirmedAt } : {}),
    },
  }
}

export function canFlagBet(expense: Expense): boolean {
  return !expense.refundedAt && !expense.billOccurrenceId && !isSavingsExpense(expense) &&
    !isSelfTaxExpense(expense) && !isReservedExpense(expense) && !isLoanPaymentExpense(expense) && !isRecoveryIncome(expense)
}

function patchBet(data: AppData, id: string, bet: ExpenseBet | undefined): AppData {
  const patch = (expense: Expense): Expense => expense.id === id ? { ...expense, bet } : expense
  return {
    ...data,
    expenses: data.expenses.map(patch),
    archives: data.archives.map((archive) => archive.expenses.some((expense) => expense.id === id)
      ? { ...archive, expenses: archive.expenses.map(patch) } : archive),
  }
}

export function setBet(data: AppData, id: string, odds: number, status: BetStatus, now = new Date()): AppData {
  if (!Number.isFinite(odds) || odds <= 1) throw new Error('1-ээс их коэффициент оруулна уу. Жишээ нь 1.61.')
  const expense = lifetimeExpenses(data).find((row) => row.id === id)
  if (!expense || !canFlagBet(expense)) throw new Error('Энэ зардлыг бооцоо гэж тэмдэглэх боломжгүй.')
  if (!positiveMoney(expense.amount) || !positiveMoney(expense.amount * odds)) throw new Error('Боломжит буцаан авах дүн буруу байна.')
  if (expense.bet?.workflow && expense.bet.status !== status) throw new Error('Үр дүнг Бооцоо табаас бүртгэнэ үү.')
  if (expense.bet?.odds === odds && expense.bet.status === status) return data
  return patchBet(data, id, { ...expense.bet, odds, status, updatedAt: now.toISOString() })
}

export function removeBet(data: AppData, id: string): AppData {
  const bet = lifetimeExpenses(data).find((row) => row.id === id)?.bet
  if (bet?.workflow) throw new Error('Үр дүнг нь бүртгэсэн бооцооны тэмдэглэгээг хасах боломжгүй.')
  if (!bet) return data
  return patchBet(data, id, undefined)
}

export function betWorkflow(expense: Expense): BetWorkflow | undefined {
  const bet = expense.bet
  if (!bet) return undefined
  if (!bet.workflow) {
    return {
      sessions: [{
        id: expense.id, stake: expense.amount, status: bet.status, createdAt: expense.createdAt,
        ...(bet.status === 'won' ? { payout: cents(expense.amount * bet.odds) / 100 } : {}),
        ...(bet.status !== 'pending' ? { settledAt: bet.updatedAt } : {}),
      }],
      phase: bet.status === 'pending' ? 'outcome' : 'concluded',
      available: 0,
    }
  }

  const { sessions, withdrawalRequestedAt, withdrawalTransactionId } = bet.workflow
  // Only the first stake was debited from the bank. Each repeat uses funds
  // already held on the betting platform.
  const remaining = sessions.reduce((balance, session, index) =>
    balance + cents(session.payout ?? 0) - (index === 0 ? 0 : cents(session.stake)), 0)
  const available = Math.max(0, remaining) / 100
  if (withdrawalTransactionId) return { sessions, phase: 'concluded', available: 0, withdrawalTransactionId }
  if (sessions.at(-1)?.status === 'pending') return { sessions, phase: 'outcome', available }
  if (withdrawalRequestedAt) return { sessions, phase: 'withdrawal', available }
  return { sessions, phase: available > 0 ? 'decision' : 'concluded', available }
}

export function pendingBets(data: AppData): Expense[] {
  return lifetimeExpenses(data).filter(({ bet }) => (bet?.workflow?.sessions.at(-1)?.status ?? bet?.status) === 'pending')
}

function activeBet(data: AppData, expenseId: string) {
  const expense = lifetimeExpenses(data).find((row) => row.id === expenseId)
  const bet = expense?.bet
  const workflow = expense ? betWorkflow(expense) : undefined
  if (!expense || !bet || !workflow) throw new Error('Энэ бооцоо олдсонгүй.')
  return { expense, bet, workflow, current: workflow.sessions[workflow.sessions.length - 1] }
}

function changedBet(): never {
  throw new Error('Бооцооны төлөв өөрчлөгдсөн байна. Одоогийн төлвийг шалгана уу.')
}

export function recordBetOutcome(
  data: AppData, expenseId: string, sessionId: string, status: 'won' | 'lost', payout?: number, now = new Date(),
): AppData {
  if (status === 'won' && !positiveMoney(payout)) throw new Error('Буцаан авах нийт дүнг оруулна уу.')
  const { bet, workflow, current } = activeBet(data, expenseId)
  const previous = workflow.sessions.find((session) => session.id === sessionId)
  const confirmed = status === 'won' && payout !== undefined ? cents(payout) / 100 : undefined
  if (bet.workflow && previous?.status === status && previous.payout === confirmed) return data
  if (workflow.phase !== 'outcome' || current.id !== sessionId) changedBet()
  const at = now.toISOString()
  const session = { ...current, status, settledAt: at, ...(confirmed !== undefined ? { payout: confirmed } : {}) }
  const sessions = [...workflow.sessions.slice(0, -1), session]
  return patchBet(data, expenseId, { ...bet, status: sessions[0].status, updatedAt: at, workflow: { sessions } })
}

export function startNextBet(data: AppData, expenseId: string, sessionId: string, stake: number, now = new Date()): AppData {
  const { bet, workflow, current } = activeBet(data, expenseId)
  if (!positiveMoney(stake)) throw new Error('Шинэ бооцоонд тавьсан дүнг оруулна уу.')
  const index = workflow.sessions.findIndex((session) => session.id === sessionId)
  const existingNext = index >= 0 ? workflow.sessions[index + 1] : undefined
  if (existingNext && cents(existingNext.stake) === cents(stake)) return data
  if (workflow.phase !== 'decision' || current.id !== sessionId) changedBet()
  if (cents(stake) > cents(workflow.available)) throw new Error('Дүн нь бооцооны үлдэгдлээс хэтэрч болохгүй.')
  const at = now.toISOString()
  const id = `bet:${expenseId}:${workflow.sessions.length + 1}`
  const sessions: BetSession[] = [...workflow.sessions, { id, stake: cents(stake) / 100, status: 'pending', createdAt: at }]
  return patchBet(data, expenseId, { ...bet, updatedAt: at, workflow: { sessions } })
}

export function requestBetWithdrawal(data: AppData, expenseId: string, sessionId: string, now = new Date()): AppData {
  const { bet, workflow, current } = activeBet(data, expenseId)
  if (current.id !== sessionId) changedBet()
  if (bet.workflow?.withdrawalRequestedAt) return data
  if (workflow.phase !== 'decision') changedBet()
  const at = now.toISOString()
  return patchBet(data, expenseId, { ...bet, updatedAt: at, workflow: { sessions: workflow.sessions, withdrawalRequestedAt: at } })
}

function eligibleIncome(data: AppData, expense: Expense): BankTransaction[] {
  const receipts = data.bankTransactions ?? []
  const debit = receipts.find((row) => row.id === expense.smsKey && row.direction === 'expense')
  const linked = new Set(lifetimeExpenses(data).flatMap((row) => row.bet?.workflow?.withdrawalTransactionId ?? []))
  for (const link of data.bankRefundLinks ?? []) linked.add(link.creditId)
  return receipts.filter((row) => row.direction === 'income' && positiveMoney(row.amount) &&
    row.date >= expense.date && (!debit || Date.parse(row.occurredAt) >= Date.parse(debit.occurredAt)) && !linked.has(row.id))
}

export function betWithdrawalCandidates(data: AppData, expense: Expense): BankTransaction[] {
  const workflow = betWorkflow(expense)
  if (workflow?.phase !== 'withdrawal') return []
  const expected = cents(workflow.available)
  return eligibleIncome(data, expense).sort((a, b) => compareBankTransactions(b, a)).slice(0, RECENT_INCOME_LIMIT)
    .sort((a, b) => Number(cents(b.amount) === expected) - Number(cents(a.amount) === expected))
}

export function linkBetWithdrawal(data: AppData, expenseId: string, transactionId: string, now = new Date()): AppData {
  const { expense, bet, workflow } = activeBet(data, expenseId)
  if (workflow.withdrawalTransactionId === transactionId) return data
  if (workflow.phase !== 'withdrawal') changedBet()
  if (!eligibleIncome(data, expense).some((row) => row.id === transactionId)) {
    throw new Error('Энэ орлогыг бооцооны таталттай холбох боломжгүй.')
  }
  const labeled = setIncomeBetFlag(data, transactionId, true, now)
  const at = now.toISOString()
  return patchBet(labeled, expenseId, {
    ...bet,
    updatedAt: at,
    workflow: { ...bet.workflow, sessions: workflow.sessions, withdrawalTransactionId: transactionId, withdrawalConfirmedAt: at },
  })
}

function summarizeBets(data: AppData, includesDate?: (date: string) => boolean) {
  const bets: Expense[] = []
  const pending: Expense[] = []
  const sessions: BetSession[] = []
  for (const expense of lifetimeExpenses(data)) {
    const workflow = betWorkflow(expense)
    if (!workflow) continue
    const included = includesDate ? workflow.sessions.filter((session, index) => {
      const date = index === 0 ? expense.date : calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(session.createdAt))
      return includesDate(date)
    }) : workflow.sessions
    if (included.length === 0) continue
    bets.push(expense)
    if (included.some((session) => session.status === 'pending')) pending.push(expense)
    sessions.push(...included)
  }
  const won = sessions.filter((session) => session.status === 'won')
  const lost = sessions.filter((session) => session.status === 'lost')
  const stakes = (rows: BetSession[]) => rows.reduce((sum, session) => sum + cents(session.stake), 0)
  const returned = won.reduce((sum, session) => sum + cents(session.payout ?? 0), 0)
  const profit = returned - stakes(won)
  const losses = stakes(lost)
  return {
    bets, pending, wins: won.length, lossesCount: lost.length,
    winRate: won.length + lost.length ? won.length / (won.length + lost.length) * 100 : null,
    // This is wager volume, including funds wagered again on the platform.
    staked: stakes(sessions) / 100,
    atRisk: stakes(sessions.filter((session) => session.status === 'pending')) / 100,
    expectedReturns: returned / 100,
    profit: profit / 100,
    losses: losses / 100,
    net: (profit - losses) / 100,
  }
}

export function betSummary(data: AppData) {
  return summarizeBets(data)
}

export function betSummaryForPeriod(data: AppData, period: BetPeriod, now = new Date()) {
  if (period === 'all') return betSummary(data)
  const today = nowInTimeZone(DEFAULT_TIME_ZONE, now)
  const weekOptions = { weekStartsOn: 1 } as const
  const [start, end] = period === 'week' ? [startOfWeek(today, weekOptions), endOfWeek(today, weekOptions)]
    : period === 'month' ? [startOfMonth(today), endOfMonth(today)]
      : [startOfYear(today), endOfYear(today)]
  const from = format(start, 'yyyy-MM-dd')
  const through = format(end, 'yyyy-MM-dd')
  return summarizeBets(data, (date) => date >= from && date <= through)
}
