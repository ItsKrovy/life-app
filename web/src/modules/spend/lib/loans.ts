import { differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns'
import type { Loan } from '../types'
import { daysInclusive, type SurvivalSnapshot } from './revenue'
import { isSavingsDate, savingsMoney } from '@/modules/savings/lib/goals'
import { afterPauseSavings } from './pause-savings'

export function isLoanPaid(loan: Pick<Loan, 'paidAt'>): boolean {
  return Boolean(loan.paidAt)
}

export function activeLoans(loans: Loan[] | undefined | null): Loan[] {
  return (loans ?? []).filter((loan) => loanRemaining(loan) > 0)
}

export function loanPaidAmount(loan: Loan): number {
  if (isLoanPaid(loan)) return loan.amount
  return savingsMoney((loan.payments ?? []).reduce((sum, payment) => sum + payment.amount, 0))
}

export function loanRemaining(loan: Loan): number {
  return Math.max(0, savingsMoney(loan.amount - loanPaidAmount(loan)))
}

export function loanReminderDays(loan: Loan): number | null {
  return loan.reminderDays === undefined ? 7 : loan.reminderDays
}

export function loanReminderDue(loan: Loan, now: Date): boolean {
  const days = daysUntilDue(loan.dueDate, now)
  const reminder = loanReminderDays(loan)
  return loanRemaining(loan) > 0 && (days <= 0 || (reminder !== null && days <= reminder))
}

export function summarizeLoans(loans: Loan[], now: Date, cycle?: { endDate: string; cash: number }) {
  const open = sortByDueDate(activeLoans(loans))
  const total = (rows: Loan[]) => savingsMoney(rows.reduce((sum, loan) => sum + loanRemaining(loan), 0))
  const overdue = open.filter(loan => daysUntilDue(loan.dueDate, now) < 0)
  const dueSoon = open.filter(loan => daysUntilDue(loan.dueDate, now) <= 7)
  const cycleDue = cycle ? total(open.filter(loan => loan.dueDate <= cycle.endDate)) : null
  return {
    outstanding: total(open),
    paid: savingsMoney(loans.reduce((sum, loan) => sum + loanPaidAmount(loan), 0)),
    overdueCount: overdue.length,
    dueSoonCount: dueSoon.length,
    dueSoonAmount: total(dueSoon),
    cycleDue,
    remainingAfterLoans: cycle && cycleDue !== null ? savingsMoney(cycle.cash - cycleDue) : null,
  }
}

export function loanCycle(survival: SurvivalSnapshot, pauseSavingsAmount: number) {
  if (survival.status !== 'active' || !survival.endDate) return undefined
  return { endDate: format(survival.endDate, 'yyyy-MM-dd'), cash: afterPauseSavings(survival.remaining, pauseSavingsAmount) ?? 0 }
}

export function sortByDueDate(loans: Loan[]): Loan[] {
  return [...loans].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}

export function soonestLoan(loans: Loan[] | undefined | null): Loan | null {
  return sortByDueDate(activeLoans(loans))[0] ?? null
}

export function parseLoanDate(iso: string): Date {
  return startOfDay(parseISO(iso))
}

/** Calendar days from today to due date. Negative = overdue. */
export function daysUntilDue(dueDate: string, now = new Date()): number {
  return differenceInCalendarDays(parseLoanDate(dueDate), startOfDay(now))
}

export type LoanUrgency = 'overdue' | 'today' | 'soon' | 'approaching' | 'later'

export function loanUrgency(daysUntil: number): LoanUrgency {
  if (daysUntil < 0) return 'overdue'
  if (daysUntil === 0) return 'today'
  if (daysUntil <= 3) return 'soon'
  if (daysUntil <= 7) return 'approaching'
  return 'later'
}

export function loanTone(urgency: LoanUrgency): 'bad' | 'warn' | 'neutral' {
  if (urgency === 'overdue' || urgency === 'today' || urgency === 'soon') {
    return 'bad'
  }
  if (urgency === 'approaching') return 'warn'
  return 'neutral'
}

export interface LoanAdvice {
  loan: Loan
  daysUntil: number
  /** Days left to set money aside (today through due date, at least 1). */
  daysLeft: number
  dailySetAside: number
  suggestedDaily: number | null
  dailyPace: number | null
  leftoverCovers: boolean
  leftover: number | null
  urgency: LoanUrgency
  tone: 'bad' | 'warn' | 'neutral'
}

export function adviseLoan(
  loan: Loan,
  now = new Date(),
  opts?: { dailyPace?: number; leftover?: number },
): LoanAdvice {
  const today = startOfDay(now)
  const due = parseLoanDate(loan.dueDate)
  const daysUntil = differenceInCalendarDays(due, today)
  const daysLeft =
    daysUntil < 0 ? 1 : Math.max(1, daysInclusive(today, due))
  const remaining = loanRemaining(loan)
  const dailySetAside = Math.ceil(remaining / daysLeft)
  const dailyPace =
    typeof opts?.dailyPace === 'number' && opts.dailyPace > 0
      ? opts.dailyPace
      : null
  const leftover =
    typeof opts?.leftover === 'number' && opts.leftover > 0
      ? opts.leftover
      : null
  const leftoverCovers = leftover != null && leftover >= remaining
  const suggestedDaily =
    dailyPace != null ? Math.max(0, Math.round(dailyPace - dailySetAside)) : null
  const urgency = loanUrgency(daysUntil)
  return {
    loan,
    daysUntil,
    daysLeft,
    dailySetAside,
    suggestedDaily,
    dailyPace,
    leftoverCovers,
    leftover,
    urgency,
    tone: loanTone(urgency),
  }
}

export function loanLabel(loan: Pick<Loan, 'note'>): string {
  const note = loan.note.trim()
  return note || 'Зээл'
}

export function createLoan(input: {
  amount: number
  dueDate: string
  note?: string
}): Loan {
  return {
    id: crypto.randomUUID(),
    amount: input.amount,
    dueDate: input.dueDate,
    note: input.note?.trim() ?? '',
    createdAt: new Date().toISOString(),
  }
}

export function normalizeLoan(raw: unknown): Loan | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<Loan>
  if (typeof r.id !== 'string' || !r.id) return null
  if (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount <= 0) {
    return null
  }
  if (!isSavingsDate(r.dueDate)) return null
  const payments = new Map((Array.isArray(r.payments) ? r.payments : [])
    .filter(payment => payment && typeof payment.id === 'string' && payment.id
      && Number.isFinite(payment.amount) && payment.amount > 0 && isSavingsDate(payment.date))
    .map(payment => [payment.id, payment]))
  return {
    id: r.id,
    amount: r.amount,
    dueDate: r.dueDate,
    note: typeof r.note === 'string' ? r.note : '',
    createdAt:
      typeof r.createdAt === 'string' && r.createdAt
        ? r.createdAt
        : new Date().toISOString(),
    paidAt:
      typeof r.paidAt === 'string' && r.paidAt ? r.paidAt : undefined,
    ...(typeof r.updatedAt === 'string' && r.updatedAt ? { updatedAt: r.updatedAt } : {}),
    ...(r.reminderDays === null || (Number.isInteger(r.reminderDays) && r.reminderDays! >= 0 && r.reminderDays! <= 90)
      ? { reminderDays: r.reminderDays } : {}),
    ...(payments.size ? { payments: [...payments.values()] } : {}),
  }
}

export function normalizeLoans(raw: unknown): Loan[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map(normalizeLoan)
    .filter((l): l is Loan => l != null)
}
