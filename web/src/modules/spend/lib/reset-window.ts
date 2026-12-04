import { format, startOfDay } from 'date-fns'
import type { AppData } from '../types'
import { hardLimitFromBalance, latestRevenue, resolveSpendFrom, survivalSnapshot } from './revenue'
import { spendableAmount } from './savings'
import { confidentSpendBuffer, recoverySnapshot, refundCreditsThrough, spendingPlanDaily, trackingPace } from './stats'

export type ResetWindowPreview = {
  cashNow: number
  remaining: number
  currentKeep: number
  currentDailyLimit: number
  daysLeft: number
  endDate: string
  recoveryDays: number
  spentThisCycle: number
  newKeep: number
  newPot: number
  newDailyLimit: number
}

function cashOnAccount(remaining: number, keep: number): number {
  return Math.max(0, Math.round(remaining) + Math.round(keep))
}

/**
 * Live-window cutoff that excludes every expense already in the document.
 *
 * SMS rows are stamped with `nowInTimeZone()` (wall-clock fields, not UTC),
 * so their `createdAt` can be hours ahead of `now.toISOString()`. A plain
 * `now` cutoff would leave today's overspend in the window and keep showing
 * recovery days after a reset.
 */
export function spendCutoffAfterExisting(
  expenses: Array<{ createdAt?: string }>,
  now = new Date(),
): string {
  let cutoff = now.toISOString()
  for (const expense of expenses) {
    const created = expense.createdAt?.trim()
    if (created && created > cutoff) cutoff = created
  }
  return cutoff
}

function clampKeep(keep: number, cashNow: number): number {
  if (!Number.isFinite(keep) || keep <= 0) return 0
  return Math.min(Math.round(keep), cashNow)
}

/** Active cycle with an end date still in the future. */
export function canResetSpendWindow(data: AppData, now = new Date()): boolean {
  const survival = survivalSnapshot(data.revenue, data.expenses, now)
  return survival.status === 'active' && Boolean(data.revenue.endDate)
}

/**
 * What leftover / daily limit / payday keep become if the live window
 * restarts from remaining cash today.
 */
export function resetWindowPreview(
  data: AppData,
  paydayKeep: number,
  now = new Date(),
): ResetWindowPreview | null {
  const survival = survivalSnapshot(data.revenue, data.expenses, now, { bankTransactions: data.bankTransactions })
  if (survival.status !== 'active' || !data.revenue.endDate || !survival.endDate) {
    return null
  }

  const remaining = Math.round(survival.remaining)
  const currentKeep = Math.round(survival.paydayKeep)
  const cashNow = cashOnAccount(remaining, currentKeep)
  const newKeep = clampKeep(paydayKeep, cashNow)
  const newPot = Math.max(0, cashNow - newKeep)
  const daysLeft = Math.max(1, survival.daysLeft)
  const currentDailyLimit = spendingPlanDaily(survival, data.budget.dailyLimit)
  const windowRecover = recoverySnapshot(
    trackingPace(data.expenses, currentDailyLimit, now),
    confidentSpendBuffer(survival, data.expenses, currentDailyLimit, now),
    currentDailyLimit,
  ).recoveryDays

  return {
    cashNow,
    remaining,
    currentKeep,
    currentDailyLimit,
    daysLeft,
    endDate: format(survival.endDate, 'yyyy-MM-dd'),
    recoveryDays: windowRecover,
    spentThisCycle: Math.round(survival.spentThisCycle),
    newKeep,
    newPot,
    newDailyLimit: hardLimitFromBalance(newPot, data.revenue.endDate, now, data.revenue.payday),
  }
}

/**
 * Restart leftover / recovery / daily limit from remaining cash.
 *
 * Safe properties:
 * - Expenses stay in history (not archived).
 * - Original cycle balance, savings, and self-tax deductions stay put.
 * - Today becomes spendFrom; pre-reset spend is absorbed into the pot.
 * - Daily limit becomes remaining (after payday keep) ÷ days left.
 */
export function resetSpendWindow(
  data: AppData,
  input: { paydayKeep: number; now?: Date },
): AppData {
  const now = input.now ?? new Date()
  const preview = resetWindowPreview(data, input.paydayKeep, now)
  const latest = latestRevenue(data.revenue)
  if (!preview || !latest || !data.revenue.endDate) return data

  const today = format(startOfDay(now), 'yyyy-MM-dd')
  const absorbed = Math.max(
    0,
    Math.round(spendableAmount(latest.amount, data.revenue) - preview.cashNow + refundCreditsThrough(data.expenses, now)),
  )

  const revenue = {
    ...data.revenue,
    windowBeforeReset: data.revenue.windowBeforeReset ?? {
      spendFrom: format(resolveSpendFrom(data.revenue, data.expenses, now), 'yyyy-MM-dd'),
      paydayKeep: data.revenue.paydayKeep,
      dailyLimit: data.budget.dailyLimit,
    },
    spendFrom: today,
    countSpendAfter: spendCutoffAfterExisting(data.expenses, now),
    paydayKeep: preview.newKeep > 0 ? preview.newKeep : undefined,
    absorbedSpend: absorbed > 0 ? absorbed : undefined,
  }

  return {
    ...data,
    revenue,
    budget: {
      ...data.budget,
      dailyLimit: preview.newDailyLimit,
      updatedAt: now.toISOString(),
    },
  }
}

/** Restore the full cycle while keeping all expenses, including later spending. */
export function canRestoreSpendWindow(data: AppData): boolean {
  return Boolean(latestRevenue(data.revenue) && data.revenue.endDate &&
    (data.revenue.windowBeforeReset || data.revenue.countSpendAfter || data.revenue.absorbedSpend))
}

export function restoreSpendWindow(data: AppData, now = new Date()): AppData {
  if (!canRestoreSpendWindow(data)) return data
  const original = data.revenue.windowBeforeReset
  const revenue = {
    ...data.revenue,
    spendFrom: original?.spendFrom ?? latestRevenue(data.revenue)!.receivedOn,
    paydayKeep: original?.paydayKeep,
    absorbedSpend: undefined,
    countSpendAfter: undefined,
    windowBeforeReset: undefined,
  }
  const snapshot = survivalSnapshot(revenue, data.expenses, now)
  return {
    ...data,
    revenue,
    budget: {
      ...data.budget,
      dailyLimit: original?.dailyLimit ?? Math.max(0, Math.round(snapshot.baselineDaily)),
      updatedAt: now.toISOString(),
    },
  }
}
