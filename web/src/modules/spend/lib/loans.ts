import { differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns'
import type { Loan } from '../types'
import { formatMoney, pluralDays } from './format'
import { daysInclusive } from './revenue'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isLoanPaid(loan: Pick<Loan, 'paidAt'>): boolean {
  return Boolean(loan.paidAt)
}

export function activeLoans(loans: Loan[] | undefined | null): Loan[] {
  return (loans ?? []).filter((l) => !isLoanPaid(l) && l.amount > 0)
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
  const dailySetAside = Math.max(1, Math.round(loan.amount / daysLeft))
  const dailyPace =
    typeof opts?.dailyPace === 'number' && opts.dailyPace > 0
      ? opts.dailyPace
      : null
  const leftover =
    typeof opts?.leftover === 'number' && opts.leftover > 0
      ? opts.leftover
      : null
  const leftoverCovers = leftover != null && leftover >= loan.amount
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
  return note || 'Loan payment'
}

export function loanTitle(advice: LoanAdvice): string {
  const name = loanLabel(advice.loan)
  if (advice.urgency === 'overdue') {
    return `${name} is ${pluralDays(Math.abs(advice.daysUntil))} overdue`
  }
  if (advice.urgency === 'today') return `${name} is due today`
  if (advice.daysUntil === 1) return `${name} is due tomorrow`
  return `${name} is due in ${pluralDays(advice.daysUntil)}`
}

export function loanDueLabel(dueDate: string): string {
  return format(parseLoanDate(dueDate), "M-'р' 'сарын' d")
}

export function loanTip(advice: LoanAdvice, currency: string): string {
  const amount = formatMoney(advice.loan.amount, currency)
  const due = loanDueLabel(advice.loan.dueDate)
  const setAside = formatMoney(advice.dailySetAside, currency)

  if (advice.urgency === 'overdue') {
    return `Pay ${amount} as soon as you can. Spend as little as possible until it's cleared.`
  }

  if (advice.leftoverCovers && advice.leftover != null) {
    return `Your leftover ${formatMoney(advice.leftover, currency)} already covers this ${amount} payment — no need to cut spending.`
  }

  if (advice.urgency === 'today') {
    return `Set aside ${amount} today if you can so you can pay it off.`
  }

  if (advice.suggestedDaily != null && advice.dailyPace != null) {
    if (advice.suggestedDaily <= 0) {
      return `Spend as little as you can for the next ${pluralDays(advice.daysLeft)} to pay this off — about ${setAside} less per day than usual so you have ${amount} by ${due}.`
    }
    return `You can spend less for the next ${pluralDays(advice.daysLeft)} to pay this off — about ${formatMoney(advice.suggestedDaily, currency)}/day instead of ${formatMoney(advice.dailyPace, currency)} (set aside ${setAside}/day) so you have ${amount} by ${due}.`
  }

  return `Set aside about ${setAside}/day for the next ${pluralDays(advice.daysLeft)} to pay ${amount} on ${due}.`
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
  if (typeof r.dueDate !== 'string' || !DATE_RE.test(r.dueDate)) return null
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
  }
}

export function normalizeLoans(raw: unknown): Loan[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map(normalizeLoan)
    .filter((l): l is Loan => l != null)
}