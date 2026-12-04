import { format, parseISO, startOfDay } from 'date-fns'
import {
  DEFAULT_SAVE_PERCENT,
  isSavingsExpense,
  type AppData,
  type CycleArchive,
  type Expense,
} from '../types'
import { createLoan, isLoanPaid } from './loans'
import { latestRevenue, recalculateHardLimit, resolveEndDate, withNewRevenueEntry } from './revenue'
import { paydayKeep, savingsAmountFor, upsertCycleSavings } from './savings'

export type NewBalanceInput = {
  amount: number
  income?: number
  endDate: string
  receivedOn?: string
  spendFrom?: string
  createdAt?: string
  openingBalance?: number
  saveThisMonth: boolean
  loan?: { amount: number; dueDate: string; note?: string }
  now?: Date
}

export type CycleStartPreview = {
  savePercent: number
  saveMinAmount: number
  savingsAmount: number
  potentialSavings: number
  finalBalance: number
}

/** Savings deduction from a typed-in balance. */
export function cycleStartPreview(
  amount: number,
  answers: { sentSavings: boolean },
): CycleStartPreview {
  const savePercent = DEFAULT_SAVE_PERCENT
  const potentialSavings = savingsAmountFor(amount, savePercent)
  const savingsAmount = answers.sentSavings ? potentialSavings : 0
  return {
    savePercent,
    saveMinAmount: 0,
    savingsAmount,
    potentialSavings,
    finalBalance: Math.max(0, Math.round(amount) - savingsAmount),
  }
}

export type ArchiveImpact = {
  expenseCount: number
  pendingLoanCount: number
  wishCount: number
  hasPriorBalance: boolean
}

/** True when saving a new balance should snapshot the current cycle first. */
export function willArchiveOnNewBalance(data: AppData): boolean {
  if (data.expenses.length > 0) return true
  if ((data.loans ?? []).some((l) => !isLoanPaid(l) && l.amount > 0)) return true
  if ((data.revenue?.entries?.length ?? 0) > 0) return true
  return false
}

export function describeArchiveImpact(data: AppData): ArchiveImpact {
  return {
    expenseCount: data.expenses.length,
    pendingLoanCount: (data.loans ?? []).filter(
      (l) => !isLoanPaid(l) && l.amount > 0,
    ).length,
    wishCount: (data.wishes ?? []).filter((w) => !w.boughtAt && w.amount > 0)
      .length,
    hasPriorBalance: (data.revenue?.entries?.length ?? 0) > 0,
  }
}

export function createCycleArchive(data: AppData, now = new Date()): CycleArchive {
  return {
    id: crypto.randomUUID(),
    archivedAt: now.toISOString(),
    expenses: data.expenses.map((e) => ({ ...e })),
    revenue: {
      ...data.revenue,
      entries: data.revenue.entries.map((e) => ({ ...e })),
    },
    loans: (data.loans ?? [])
      .filter((l) => !isLoanPaid(l) && l.amount > 0)
      .map((l) => ({ ...l })),
    selfTax: { ...data.selfTax },
    budget: { ...data.budget },
  }
}

/**
 * Close the live cycle (if any), then start a new current-balance window.
 *
 * Safe properties:
 * - Past expenses move into `archives` (never deleted).
 * - Pending loans are dropped from live data (copied into the archive).
 * - Paid loans and wishlist items stay.
 * - Expense tracking starts enabled.
 */
export function applyNewBalance(data: AppData, input: NewBalanceInput): AppData {
  const now = input.now ?? new Date()
  const today = startOfDay(now)
  const receivedOn = input.receivedOn ?? format(today, 'yyyy-MM-dd')
  const savePercent = DEFAULT_SAVE_PERCENT
  const shouldArchive = willArchiveOnNewBalance(data)
  const archive = shouldArchive ? createCycleArchive(data, now) : null

  const latest = latestRevenue(data.revenue)
  const sameDay = Boolean(latest && latest.receivedOn === receivedOn)
  const reuseSavingsId = sameDay
    ? data.expenses.find(
        (e) => isSavingsExpense(e) && e.revenueEntryId === latest!.id,
      )?.id
    : undefined

  const paidLoans = (data.loans ?? []).filter((l) => isLoanPaid(l))
  const newLoan = input.loan ? createLoan(input.loan) : undefined

  const revenue = withNewRevenueEntry(
    {
      payday: data.revenue.payday,
      entries: [],
      endDate: input.endDate,
      spendFrom: input.spendFrom ?? format(today, 'yyyy-MM-dd'),
      setupMode: 'balance',
      saveThisMonth: input.saveThisMonth,
      savePercent,
      paydayKeep: paydayKeep(data.revenue) || undefined,
    },
    { amount: input.amount, income: input.income, receivedOn, createdAt: input.createdAt ?? now.toISOString(), openingBalance: input.openingBalance },
  )

  const entry = latestRevenue(revenue)
  let expenses: Expense[] = []
  if (entry) {
    expenses = upsertCycleSavings(
      [],
      revenue.entries,
      entry,
      input.saveThisMonth,
      savePercent,
      { reuseId: reuseSavingsId },
    )
  }

  const dailyLimit = recalculateHardLimit(
    input.amount,
    input.endDate,
    revenue,
    expenses,
    today,
  )

  return {
    ...data,
    expenses,
    revenue,
    loans: newLoan ? [newLoan, ...paidLoans] : paidLoans,
    selfTax: { accrued: 0, rate: 0 },
    settings: {
      ...data.settings,
      trackingEnabled: true,
    },
    budget: {
      ...data.budget,
      dailyLimit,
      updatedAt: now.toISOString(),
    },
    archives: archive
      ? [archive, ...(data.archives ?? [])]
      : (data.archives ?? []),
  }
}

/**
 * Live + archived expenses for the savings bridge.
 * Live rows win on id so a same-day balance correction updates the transfer
 * instead of stacking a second deposit.
 */
export function expensesForSavingsSync(data: AppData): Expense[] {
  const byId = new Map<string, Expense>()
  for (const archive of data.archives ?? []) {
    for (const expense of archive.expenses) {
      byId.set(expense.id, expense)
    }
  }
  for (const expense of data.expenses) {
    byId.set(expense.id, expense)
  }
  return [...byId.values()]
}

/** Unique expenses across live + archives (live wins on id). */
export function lifetimeExpenses(data: AppData): Expense[] {
  return expensesForSavingsSync(data)
}

export function archivePeriodLabel(archive: CycleArchive): string {
  const from = archive.revenue.spendFrom
  const end = archive.revenue.endDate && resolveEndDate(archive.revenue)
  const fmt = (iso: string) => {
    const d = parseISO(iso.length === 10 ? `${iso}T12:00:00` : iso)
    if (Number.isNaN(d.getTime())) return iso
    return format(d, "yyyy.MM.dd")
  }
  if (from && end) return `${fmt(from)} – ${format(end, 'yyyy.MM.dd')}`
  if (end) return `Through ${format(end, 'yyyy.MM.dd')}`
  if (from) return `From ${fmt(from)}`
  return fmt(archive.archivedAt)
}
