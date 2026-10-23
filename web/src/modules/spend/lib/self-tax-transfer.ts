import { differenceInCalendarDays, parseISO } from 'date-fns'
import type { AppData, Expense } from '../types'
import { isSavingsExpense, isSelfTaxExpense } from '../types'
import { retargetStartBalance, reconfigureLimitsFromRemaining } from './apply-expense'
import { survivalSnapshot } from './revenue'
import { resolveSelfTax, selfTaxPaidNote } from './selfTax'

export type SelfTaxTransfer = {
  sourceId: string
  cycleEntryId: string
  amount: number
  accrued: number
  date: string
}

/** Conservatively join the old Sent row to a unique same-day bank savings row. */
export function coalesceSelfTaxTransfers(rows: Expense[]): Expense[] {
  let expenses = rows;
  for (const manual of rows) {
    if (!isSelfTaxExpense(manual) || manual.smsKey) continue;
    const manualMatches = rows.filter((e) => isSelfTaxExpense(e) && !e.smsKey
      && e.date === manual.date && Math.round(e.amount) === Math.round(manual.amount));
    if (manualMatches.length !== 1) continue;
    const matches = expenses.filter((e) => e.id !== manual.id && e.smsKey
      && e.date === manual.date && Math.round(e.amount) === Math.round(manual.amount)
      && (!e.selfTaxReceiptId || !manual.selfTaxReceiptId || e.selfTaxReceiptId === manual.selfTaxReceiptId)
      && (isSavingsExpense(e) || isSelfTaxExpense(e) || /\bsavings?\b/i.test(e.note)));
    if (matches.length !== 1) continue;
    const sms = matches[0]!;
    // Preserve the stable confirmation id and bank evidence in a single row.
    expenses = expenses.filter((e) => e.id !== sms.id).map((e) => e.id === manual.id
      ? { ...e, smsKey: sms.smsKey, note: sms.note, taxedAmount: undefined } : e);
  }
  const receipts = new Set<string>();
  return expenses.filter((e) => {
    if (!e.selfTaxReceiptId) return true;
    if (receipts.has(e.selfTaxReceiptId)) return false;
    receipts.add(e.selfTaxReceiptId);
    return true;
  });
}

/** One confirmation clears the old pot and reuses any bank transfer already recorded. */
export function recordSelfTaxTransfer(data: AppData, input: SelfTaxTransfer, now = new Date()): AppData {
  const all = [...data.expenses, ...data.archives.flatMap((a) => a.expenses)]
  if (all.some((e) => e.selfTaxReceiptId === input.sourceId)) return data
  const live = data.revenue.entries.some((e) => e.id === input.cycleEntryId)
  const archive = data.archives.find((a) => a.revenue.entries.some((e) => e.id === input.cycleEntryId))
  if (!live && !archive) return data
  const cycle = live ? data : archive!
  const amount = Math.round(input.amount)
  const matches = cycle.expenses.filter((e) => !e.selfTaxReceiptId
    && Math.abs(differenceInCalendarDays(parseISO(e.date), parseISO(input.date))) <= 3
    && Math.round(e.amount) === amount && (isSavingsExpense(e) || isSelfTaxExpense(e)
      || (e.smsKey && /\bsavings?\b/i.test(e.note))))
  const sameDay = matches.filter((e) => e.date === input.date)
  const pool = sameDay.length ? sameDay : matches
  const existing = pool.length === 1 ? pool[0] : undefined
  // An SMS or the old Sent action may already have paid this exact pot.
  const alreadySettled = existing && isSelfTaxExpense(existing)
    ? (existing.selfTaxSettled ?? input.accrued) : 0
  const settled = Math.max(0, input.accrued - alreadySettled)
  const expense: Expense = {
    ...existing,
    id: existing?.id ?? `self-tax:${input.sourceId}`,
    amount,
    category: 'self_tax', kind: 'self_tax',
    note: existing?.note || selfTaxPaidNote(),
    date: existing?.date ?? input.date, createdAt: existing?.createdAt ?? now.toISOString(),
    revenueEntryId: input.cycleEntryId,
    selfTaxReceiptId: input.sourceId,
    selfTaxSettled: input.accrued,
    taxedAmount: undefined,
  }
  const expenses = [expense, ...cycle.expenses.filter((e) => e.id !== existing?.id)]
  const alreadyDeducted = existing?.revenueEntryId ? amount : 0
  const revenue = { ...cycle.revenue,
    selfTaxDue: cycle.revenue.selfTaxDue ?? input.accrued,
    selfTaxDeducted: (cycle.revenue.selfTaxDeducted ?? 0) + amount - alreadyDeducted,
  }
  if (!live) return { ...data, archives: data.archives.map((a) => a.id === archive!.id ? { ...a, expenses, revenue } : a) }
  const current = resolveSelfTax(data.selfTax)
  let next: AppData = { ...data, expenses, revenue,
    selfTax: { ...current, accrued: Math.max(0, current.accrued - settled) } }
  if (existing && !existing.revenueEntryId) {
    // The bank already removed this cash. Recording the receipt must not remove it again.
    const remaining = survivalSnapshot(data.revenue, data.expenses, now).remaining
    next = retargetStartBalance(next, remaining, now, { allowIncrease: true })
  }
  return reconfigureLimitsFromRemaining(next, now)
}
