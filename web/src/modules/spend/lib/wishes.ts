import type { Loan, Wish } from '../types'
import { formatMoney, pluralDays } from './format'
import { activeLoans } from './loans'

export function isWishBought(wish: Pick<Wish, 'boughtAt'>): boolean {
  return Boolean(wish.boughtAt)
}

export function activeWishes(wishes: Wish[] | undefined | null): Wish[] {
  return (wishes ?? []).filter((w) => !isWishBought(w) && w.amount > 0 && w.name.trim())
}

/** Side goals stay quiet whenever a loan is still due. */
export function wishesArePaused(loans: Loan[] | undefined | null): boolean {
  return activeLoans(loans).length > 0
}

export function sortWishesForTracking(wishes: Wish[]): Wish[] {
  return [...wishes].sort((a, b) =>
    Number(Boolean(b.priority)) - Number(Boolean(a.priority)) ||
    a.amount - b.amount || a.createdAt.localeCompare(b.createdAt),
  )
}

/** Priority goals first; within each group, prefer the cheapest, then oldest. */
export function pickWishToTrack(
  wishes: Wish[] | undefined | null,
  leftover?: number,
): Wish | null {
  const active = sortWishesForTracking(activeWishes(wishes))
  if (!active.length) return null
  if (active[0].priority) return active[0]
  if (typeof leftover === 'number' && leftover > 0) {
    const covered = active.find((w) => leftover >= w.amount)
    if (covered) return covered
  }
  return active[0] ?? null
}

export interface WishAdvice {
  wish: Wish
  leftover: number | null
  leftoverCovers: boolean
  stillNeeded: number
  dailyPlan: number | null
  daysToCover: number | null
}

export function adviseWish(
  wish: Wish,
  opts?: { leftover?: number; dailyPlan?: number },
): WishAdvice {
  const leftover =
    typeof opts?.leftover === 'number' && opts.leftover > 0
      ? opts.leftover
      : null
  const leftoverCovers = leftover != null && leftover >= wish.amount
  const stillNeeded = leftoverCovers ? 0 : wish.amount - (leftover ?? 0)
  const dailyPlan =
    typeof opts?.dailyPlan === 'number' && opts.dailyPlan > 0
      ? opts.dailyPlan
      : null
  const daysToCover =
    dailyPlan != null && stillNeeded > 0
      ? Math.max(1, Math.ceil(stillNeeded / dailyPlan))
      : null
  return {
    wish,
    leftover,
    leftoverCovers,
    stillNeeded,
    dailyPlan,
    daysToCover,
  }
}

export function wishLabel(wish: Pick<Wish, 'name'>): string {
  return wish.name.trim() || 'this'
}

/** Leftover vs price and how long leftover growth would take. */
export function wishTip(advice: WishAdvice, currency: string): string {
  const name = wishLabel(advice.wish)
  const amount = formatMoney(advice.wish.amount, currency)
  const saved =
    advice.leftover != null ? formatMoney(advice.leftover, currency) : null
  const needed =
    advice.stillNeeded > 0 ? formatMoney(advice.stillNeeded, currency) : null

  if (advice.leftoverCovers && saved) {
    return `${saved} leftover covers ${name}.`
  }

  if (saved && needed && advice.daysToCover != null) {
    return `${saved} of ${amount} toward ${name}. ${needed} more — about ${pluralDays(advice.daysToCover)}.`
  }

  if (needed && advice.daysToCover != null) {
    return `${name} needs ${amount} — about ${pluralDays(advice.daysToCover)}.`
  }

  if (saved && needed) {
    return `${saved} of ${amount} toward ${name}. ${needed} more.`
  }

  return `${name} needs ${amount}.`
}

export function createWish(input: { name: string; amount: number; priority?: boolean }): Wish {
  return {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    amount: input.amount,
    createdAt: new Date().toISOString(),
    priority: input.priority === true,
  }
}

export function normalizeWish(raw: unknown): Wish | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<Wish>
  if (typeof r.id !== 'string' || !r.id) return null
  if (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount <= 0) {
    return null
  }
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!name) return null
  return {
    id: r.id,
    name,
    amount: r.amount,
    priority: r.priority === true,
    createdAt:
      typeof r.createdAt === 'string' && r.createdAt
        ? r.createdAt
        : new Date().toISOString(),
    boughtAt:
      typeof r.boughtAt === 'string' && r.boughtAt ? r.boughtAt : undefined,
  }
}

export function normalizeWishes(raw: unknown): Wish[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map(normalizeWish)
    .filter((w): w is Wish => w != null)
}
