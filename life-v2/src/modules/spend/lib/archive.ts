import { format, parseISO, startOfDay } from 'date-fns'
import {
  DEFAULT_SAVE_PERCENT,
  isSavingsExpense,
  isSelfTaxExpense,
  MIN_SAVE_AMOUNT,
  type AppData,
  type CycleArchive,
  type Expense,
} from '../types'
import { createLoan, isLoanPaid } from './loans'
import { latestRevenue, recalculateHardLimit, withNewRevenueEntry } from './revenue'
import { paydayKeep, savingsAmountFor, upsertCycleSavings } from './savings'
import { resolveSelfTax, upsertCycleSelfTax } from './selfTax'

export type NewBalanceInput = {
  amount: number
  endDate: string
  receivedOn?: string
  saveThisMonth: boolean
  /** Deduct accrued self-tax from the new pot and log a savings transfer. */
  paySelfTax?: boolean
  loan?: { amount: number; dueDate: string; note?: string }
  now?: Date
}

export type CycleStartPreview = {
  savePercent: number
  saveMinAmount: number
  savingsAmount: number
  potentialSavings: number
  selfTaxAccrued: number
  selfTaxAmount: number
  finalBalance: number
}

/** Savings / self-tax deductions from a typed-in balance. */
export function cycleStartPreview(
  amount: number,
  data: Pick<AppData, 'revenue' | 'selfTax'>,
  answers: { sentSavings: boolean; sentSelfTax: boolean },
): CycleStartPreview {
  const savePercent = DEFAULT_SAVE_PERCENT
  const saveMinAmount = MIN_SAVE_AMOUNT
  const selfTaxAccrued = resolveSelfTax(data.selfTax).accrued
  const potentialSavings = savingsAmountFor(amount, savePercent, saveMinAmount)
  const savingsAmount = answers.sentSavings ? potentialSavings : 0
  const selfTaxAmount = answers.sentSelfTax ? selfTaxAccrued : 0
  return {
    savePercent,
    saveMinAmount,
    savingsAmount,
    potentialSavings,
    selfTaxAccrued,
    selfTaxAmount,
    finalBalance: Math.max(0, Math.round(amount) - savingsAmount - selfTaxAmount),
  }
}

export type ArchiveImpact = {
  expenseCount: number
  pendingLoanCount: number
  selfTaxAccrued: number
  wishCount: number
  hasPriorBalance: boolean
}

/** True when saving a new balance should snapshot the current cycle first. */
export function willArchiveOnNewBalance(data: AppData): boolean {
  if (data.expenses.length > 0) return true
  if ((data.loans ?? []).some((l) => !isLoanPaid(l) && l.amount > 0)) return true
  if ((data.selfTax?.accrued ?? 0) > 0) return true
  if ((data.revenue?.entries?.length ?? 0) > 0) return true
  return false
}

export function describeArchiveImpact(data: AppData): ArchiveImpact {
  return {
    expenseCount: data.expenses.length,
    pendingLoanCount: (data.loans ?? []).filter(
      (l) => !isLoanPaid(l) && l.amount > 0,
    ).length,
    selfTaxAccrued: data.selfTax?.accrued ?? 0,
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
    selfTax: { ...resolveSelfTax(data.selfTax) },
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
 * - Self-tax accrued stays unless they said they already sent it
 *   (then it is deducted from the new pot and the pot resets).
 *   The previous pot is always in the archive.
 * - Tracking turns back on so the new cycle records expenses.
 */
export function applyNewBalance(data: AppData, input: NewBalanceInput): AppData {
  const now = input.now ?? new Date()
  const today = startOfDay(now)
  const receivedOn = input.receivedOn ?? format(today, 'yyyy-MM-dd')
  const savePercent = DEFAULT_SAVE_PERCENT
  const saveMinAmount = MIN_SAVE_AMOUNT
  const preview = cycleStartPreview(input.amount, data, {
    sentSavings: input.saveThisMonth,
    sentSelfTax: Boolean(input.paySelfTax),
  })
  const shouldArchive = willArchiveOnNewBalance(data)
  const archive = shouldArchive ? createCycleArchive(data, now) : null

  const latest = latestRevenue(data.revenue)
  const sameDay = Boolean(latest && latest.receivedOn === receivedOn)
  const reuseSavingsId = sameDay
    ? data.expenses.find(
        (e) => isSavingsExpense(e) && e.revenueEntryId === latest!.id,
      )?.id
    : undefined
  const reuseSelfTaxId = sameDay
    ? data.expenses.find(
        (e) => isSelfTaxExpense(e) && e.revenueEntryId === latest!.id,
      )?.id
    : undefined

  const paidLoans = (data.loans ?? []).filter((l) => isLoanPaid(l))
  const newLoan = input.loan ? createLoan(input.loan) : undefined
  const currentSelfTax = resolveSelfTax(data.selfTax)

  const revenue = withNewRevenueEntry(
    {
      payday: data.revenue.payday,
      entries: [],
      endDate: input.endDate,
      spendFrom: format(today, 'yyyy-MM-dd'),
      setupMode: 'balance',
      saveThisMonth: input.saveThisMonth,
      savePercent,
      saveMinAmount,
      selfTaxDeducted: preview.selfTaxAmount > 0 ? preview.selfTaxAmount : undefined,
      paydayKeep: paydayKeep(data.revenue) || undefined,
    },
    { amount: input.amount, receivedOn },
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
      { reuseId: reuseSavingsId, minAmount: saveMinAmount },
    )
    expenses = upsertCycleSelfTax(
      expenses,
      revenue.entries,
      entry,
      Boolean(input.paySelfTax),
      preview.selfTaxAmount,
      { reuseId: reuseSelfTaxId },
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
    selfTax: input.paySelfTax
      ? { ...currentSelfTax, accrued: 0 }
      : currentSelfTax,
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
  const end = archive.revenue.endDate
  const fmt = (iso: string) => {
    const d = parseISO(iso.length === 10 ? `${iso}T12:00:00` : iso)
    if (Number.isNaN(d.getTime())) return iso
    return format(d, 'MMM d, yyyy')
  }
  if (from && end) return `${fmt(from)} – ${fmt(end)}`
  if (end) return `Through ${fmt(end)}`
  if (from) return `From ${fmt(from)}`
  return fmt(archive.archivedAt)
}
