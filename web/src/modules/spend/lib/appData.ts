import { readBankSwitch } from './bank-switch'
import {
  createDefaultAppData,
  DEFAULT_CURRENCY,
  DEFAULT_DAILY_LIMIT,
  DEFAULT_PAYDAY,
  DEFAULT_SAVE_PERCENT,
  isTrackingEnabled,
  canRefundExpense,
  isRecoveryIncome,
  usesDifferentSource,
  type AppData,
  type BankTransaction,
  type AppSettings,
  type Budget,
  type CycleArchive,
  type Expense,
  type Loan,
  type RevenueConfig,
  type SelfTax,
  type Wish,
} from '../types'
import { normalizeLoans } from './loans'
import { normalizeCategories } from './categories'
import { normalizeWishes } from './wishes'
import { coalesceSelfTaxTransfers } from './self-tax-transfer'
import { normalizeBankTransactions, normalizeDailyBalances } from './bank-ledger'
import { normalizeExpenseBet } from './bets'
import { normalizePauseSavings } from './pause-savings'
import { normalizeBankRefundLinks } from './bank-refund'

/** Normalize unknown JSON into a valid AppData document. */
export function normalizeAppData(raw: unknown): AppData {
  const base = createDefaultAppData()
  if (!raw || typeof raw !== 'object') return base

  const data = raw as Partial<AppData> & {
    expenses?: Expense[]
    budget?: Partial<Budget>
    settings?: Partial<AppSettings>
    revenue?: Partial<RevenueConfig>
    selfTax?: Partial<SelfTax>
    loans?: Loan[]
    wishes?: Wish[]
    archives?: CycleArchive[]
  }

  const hadLegacyDefault =
    data.budget?.dailyLimit === 100_000 &&
    !data.revenue?.setupMode &&
    !(Array.isArray(data.revenue?.entries) && data.revenue.entries.length > 0)

  const dailyLimit = hadLegacyDefault
    ? 0
    : typeof data.budget?.dailyLimit === 'number' && data.budget.dailyLimit >= 0
      ? data.budget.dailyLimit
      : DEFAULT_DAILY_LIMIT

  const payday =
    typeof data.revenue?.payday === 'number' &&
    data.revenue.payday >= 1 &&
    data.revenue.payday <= 31
      ? data.revenue.payday
      : DEFAULT_PAYDAY

  const setupMode =
    data.revenue?.setupMode === 'balance' ||
    data.revenue?.setupMode === 'daily_default'
      ? data.revenue.setupMode
      : Array.isArray(data.revenue?.entries) && data.revenue.entries.length > 0
        ? 'balance'
        : undefined

  const savePercent =
    typeof data.revenue?.savePercent === 'number' &&
    data.revenue.savePercent > 0 &&
    data.revenue.savePercent < 100
      ? data.revenue.savePercent
      : DEFAULT_SAVE_PERCENT

  const saveMinAmount =
    typeof data.revenue?.saveMinAmount === 'number' &&
    Number.isFinite(data.revenue.saveMinAmount) &&
    data.revenue.saveMinAmount >= 0
      ? Math.round(data.revenue.saveMinAmount)
      : undefined

  const bankTransactions = normalizeBankTransactions(data.bankTransactions)
  const expenses = normalizeExpenses(data.expenses, bankTransactions)
  // Old Sent rows counted as spending. Move that cash deduction to the cycle
  // reserve once, retaining the row as a transfer and preserving cash remaining.
  const entry = data.revenue?.entries?.[0]
  const legacyPayments = entry ? expenses.filter((e) => e.kind === 'self_tax' && !e.revenueEntryId) : []
  const legacyDeduction = legacyPayments.reduce((sum, e) => sum + Math.round(e.amount), 0)
  for (const payment of legacyPayments) payment.revenueEntryId = entry!.id

  const normalized: AppData = {
    version: 1,
    missingAmounts:
      typeof data.missingAmounts === 'number' &&
      Number.isFinite(data.missingAmounts) &&
      data.missingAmounts >= 0
        ? Math.round(data.missingAmounts)
        : 0,
    expenses,
    bankTransactions,
    bankSwitch: readBankSwitch(data.bankSwitch),
    bankCategoryLabels: Array.isArray(data.bankCategoryLabels) ? data.bankCategoryLabels.filter((label) =>
      label && typeof label.id === 'string' && label.id && typeof label.category === 'string' && label.category,
    ).map(({ id, category }) => ({ id, category })) : [],
    incomeBetFlags: Array.isArray(data.incomeBetFlags) ? data.incomeBetFlags.filter((flag) =>
      flag && typeof flag.id === 'string' && flag.id && typeof flag.flagged === 'boolean' &&
      typeof flag.updatedAt === 'string' && Number.isFinite(Date.parse(flag.updatedAt)),
    ).map(({ id, flagged, updatedAt }) => ({ id, flagged, updatedAt })) : [],
    dailyBalances: normalizeDailyBalances(data.dailyBalances),
    pauseSavings: normalizePauseSavings(data.pauseSavings),
    budget: {
      dailyLimit,
      monthlyLimit:
        typeof data.budget?.monthlyLimit === 'number' && data.budget.monthlyLimit > 0
          ? data.budget.monthlyLimit
          : undefined,
      updatedAt: data.budget?.updatedAt ?? new Date().toISOString(),
    },
    settings: {
      currency: data.settings?.currency ?? DEFAULT_CURRENCY,
      trackingEnabled: isTrackingEnabled(data.settings),
      smsSender: normalizeSmsSender(data.settings?.smsSender),
      categories: normalizeCategories(data.settings?.categories),
    },
    revenue: {
      payday,
      entries: Array.isArray(data.revenue?.entries) ? data.revenue.entries : [],
      endDate:
        typeof data.revenue?.endDate === 'string' && data.revenue.endDate
          ? data.revenue.endDate
          : undefined,
      spendFrom:
        typeof data.revenue?.spendFrom === 'string' && data.revenue.spendFrom
          ? data.revenue.spendFrom
          : undefined,
      setupMode,
      saveThisMonth: Boolean(data.revenue?.saveThisMonth),
      savePercent,
      saveMinAmount,
      selfTaxDeducted:
        typeof data.revenue?.selfTaxDeducted === 'number' &&
        data.revenue.selfTaxDeducted > 0
          ? Math.round(data.revenue.selfTaxDeducted) + legacyDeduction
          : legacyDeduction || undefined,
      selfTaxDue: undefined,
      paydayKeep:
        typeof data.revenue?.paydayKeep === 'number' &&
        Number.isFinite(data.revenue.paydayKeep) &&
        data.revenue.paydayKeep > 0
          ? Math.round(data.revenue.paydayKeep)
          : undefined,
      absorbedSpend:
        typeof data.revenue?.absorbedSpend === 'number' &&
        Number.isFinite(data.revenue.absorbedSpend) &&
        data.revenue.absorbedSpend > 0
          ? Math.round(data.revenue.absorbedSpend)
          : undefined,
      windowBeforeReset: data.revenue?.windowBeforeReset,
      countSpendAfter:
        typeof data.revenue?.countSpendAfter === 'string' &&
        data.revenue.countSpendAfter
          ? data.revenue.countSpendAfter
          : undefined,
    },
    // Retired feature: old/offline documents cannot restore an unpaid obligation.
    selfTax: { accrued: 0, rate: 0 },
    loans: normalizeLoans(data.loans),
    wishes: normalizeWishes(data.wishes),
    archives: normalizeArchives(data.archives, bankTransactions),
    seenSmsKeys: normalizeSeenSmsKeys(data.seenSmsKeys),
    updatedAt:
      typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
  }
  normalized.bankRefundLinks = normalizeBankRefundLinks(normalized, data.bankRefundLinks)
  return normalized
}

function normalizeSmsSender(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const sender = raw.trim()
  return sender.length > 0 ? sender : undefined
}

function normalizeSeenSmsKeys(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const keys = raw.filter(
    (key): key is string => typeof key === 'string' && key.length > 0,
  )
  return keys.length > 0 ? keys : undefined
}

function normalizeArchives(raw: unknown, transactions: BankTransaction[]): CycleArchive[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((archive) => normalizeCycleArchive(archive, transactions))
    .filter((a): a is CycleArchive => a != null)
}

function normalizeCycleArchive(raw: unknown, transactions: BankTransaction[]): CycleArchive | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<CycleArchive>
  if (typeof r.id !== 'string' || !r.id) return null

  const payday =
    typeof r.revenue?.payday === 'number' &&
    r.revenue.payday >= 1 &&
    r.revenue.payday <= 31
      ? r.revenue.payday
      : DEFAULT_PAYDAY

  const savePercent =
    typeof r.revenue?.savePercent === 'number' &&
    r.revenue.savePercent > 0 &&
    r.revenue.savePercent < 100
      ? r.revenue.savePercent
      : DEFAULT_SAVE_PERCENT

  const saveMinAmount =
    typeof r.revenue?.saveMinAmount === 'number' &&
    Number.isFinite(r.revenue.saveMinAmount) &&
    r.revenue.saveMinAmount >= 0
      ? Math.round(r.revenue.saveMinAmount)
      : undefined

  const setupMode =
    r.revenue?.setupMode === 'balance' || r.revenue?.setupMode === 'daily_default'
      ? r.revenue.setupMode
      : undefined

  return {
    id: r.id,
    archivedAt:
      typeof r.archivedAt === 'string' && r.archivedAt
        ? r.archivedAt
        : new Date().toISOString(),
    expenses: normalizeExpenses(r.expenses, transactions),
    revenue: {
      payday,
      entries: Array.isArray(r.revenue?.entries) ? r.revenue.entries : [],
      endDate:
        typeof r.revenue?.endDate === 'string' && r.revenue.endDate
          ? r.revenue.endDate
          : undefined,
      spendFrom:
        typeof r.revenue?.spendFrom === 'string' && r.revenue.spendFrom
          ? r.revenue.spendFrom
          : undefined,
      setupMode,
      saveThisMonth: Boolean(r.revenue?.saveThisMonth),
      savePercent,
      saveMinAmount,
      selfTaxDeducted:
        typeof r.revenue?.selfTaxDeducted === 'number' &&
        r.revenue.selfTaxDeducted > 0
          ? Math.round(r.revenue.selfTaxDeducted)
          : undefined,
      selfTaxDue: typeof r.revenue?.selfTaxDue === 'number' && Number.isFinite(r.revenue.selfTaxDue)
        ? Math.max(0, Math.round(r.revenue.selfTaxDue)) : undefined,
      paydayKeep:
        typeof r.revenue?.paydayKeep === 'number' &&
        Number.isFinite(r.revenue.paydayKeep) &&
        r.revenue.paydayKeep > 0
          ? Math.round(r.revenue.paydayKeep)
          : undefined,
      absorbedSpend:
        typeof r.revenue?.absorbedSpend === 'number' &&
        Number.isFinite(r.revenue.absorbedSpend) &&
        r.revenue.absorbedSpend > 0
          ? Math.round(r.revenue.absorbedSpend)
          : undefined,
      windowBeforeReset: r.revenue?.windowBeforeReset,
      countSpendAfter:
        typeof r.revenue?.countSpendAfter === 'string' &&
        r.revenue.countSpendAfter
          ? r.revenue.countSpendAfter
          : undefined,
    },
    loans: normalizeLoans(r.loans),
    selfTax: {
      accrued: typeof r.selfTax?.accrued === 'number' && Number.isFinite(r.selfTax.accrued)
        ? Math.max(0, Math.round(r.selfTax.accrued)) : 0,
      rate: typeof r.selfTax?.rate === 'number' && Number.isFinite(r.selfTax.rate) && r.selfTax.rate >= 0
        ? r.selfTax.rate : 15,
    },
    budget: {
      dailyLimit:
        typeof r.budget?.dailyLimit === 'number' && r.budget.dailyLimit >= 0
          ? r.budget.dailyLimit
          : DEFAULT_DAILY_LIMIT,
      monthlyLimit:
        typeof r.budget?.monthlyLimit === 'number' && r.budget.monthlyLimit > 0
          ? r.budget.monthlyLimit
          : undefined,
      updatedAt: r.budget?.updatedAt ?? new Date().toISOString(),
    },
  }
}

/** Recovery marks always use the immutable income receipt, never cached amounts. */
function normalizeExpenses(raw: unknown, transactions: BankTransaction[]): Expense[] {
  if (!Array.isArray(raw)) return []
  const income = new Map(transactions.filter((row) => row.direction === 'income').map((row) => [row.id, row]))
  const rows = (raw as Expense[]).flatMap((expense) => {
    if (!expense?.id) return []
    if (!isRecoveryIncome(expense)) return [expense]
    const receipt = expense.smsKey ? income.get(expense.smsKey) : undefined
    return receipt ? [{ ...expense, id: `recovery:${receipt.id}`, amount: receipt.amount,
      note: receipt.note, date: receipt.date, createdAt: receipt.occurredAt }] : []
  })
  return coalesceSelfTaxTransfers(dedupeExpenses(rows.map(normalizeExpense)))
}

/** One row per id, and one row per bank-SMS key. Keeps the newer createdAt. */
export function dedupeExpenses(expenses: Expense[]): Expense[] {
  const winner = new Map<string, Expense>()
  const keyOf = (expense: Expense) => {
    const sms = expense.smsKey?.trim()
    return sms ? `sms:${sms}` : `id:${expense.id}`
  }
  for (const expense of expenses) {
    if (!expense?.id) continue
    const key = keyOf(expense)
    const prior = winner.get(key)
    if (!prior || expense.createdAt >= prior.createdAt) winner.set(key, expense)
  }
  const seen = new Set<string>()
  const result: Expense[] = []
  for (const expense of expenses) {
    if (!expense?.id || seen.has(expense.id)) continue
    if (winner.get(keyOf(expense)) !== expense) continue
    seen.add(expense.id)
    result.push(expense)
  }
  return result
}

function normalizeExpense(raw: Expense): Expense {
  if (isRecoveryIncome(raw)) return {
    id: raw.id, kind: 'recovery', category: 'other', amount: raw.amount,
    note: raw.note, date: raw.date, createdAt: raw.createdAt, smsKey: raw.smsKey,
    recoveredAt: typeof raw.recoveredAt === 'string' && Number.isFinite(Date.parse(raw.recoveredAt))
      ? raw.recoveredAt : raw.createdAt,
  }
  const refundedAt = canRefundExpense(raw) && typeof raw.refundedAt === 'string' &&
    Number.isFinite(Date.parse(raw.refundedAt)) ? raw.refundedAt : undefined
  const refundReceivedOn = refundedAt && typeof raw.refundReceivedOn === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(raw.refundReceivedOn) &&
    Number.isFinite(Date.parse(raw.refundReceivedOn)) &&
    new Date(raw.refundReceivedOn).toISOString().slice(0, 10) === raw.refundReceivedOn
    ? raw.refundReceivedOn : undefined
  const roundedRefund = refundReceivedOn && typeof raw.refundAmount === 'number' &&
    Number.isFinite(raw.refundAmount) && raw.refundAmount > 0
    ? Math.round(raw.refundAmount * 100) / 100 : 0
  const refundAmount = roundedRefund > 0 ? roundedRefund : undefined
  const isSelfTax = raw.kind === 'self_tax' || raw.category === 'self_tax'
  const isReserved = !isSelfTax && raw.kind === 'reserved'
  const isLoan = raw.kind === 'loan'
  const isSavings =
    !isSelfTax && !isReserved && (raw.kind === 'savings' || raw.category === 'savings')
  const billId = typeof raw.billId === 'string' && raw.billId ? raw.billId : undefined
  const billOccurrenceId =
    typeof raw.billOccurrenceId === 'string' && raw.billOccurrenceId
      ? raw.billOccurrenceId
      : undefined
  return {
    ...raw,
    differentSource: usesDifferentSource(raw) || undefined,
    bet: normalizeExpenseBet(raw),
    refundedAt,
    refundAmount,
    refundReceivedOn: refundAmount ? refundReceivedOn : undefined,
    refundUpdatedAt: refundAmount && typeof raw.refundUpdatedAt === 'string' &&
      Number.isFinite(Date.parse(raw.refundUpdatedAt)) ? raw.refundUpdatedAt : undefined,
    refundedTax: refundedAt && typeof raw.refundedTax === 'number' &&
      Number.isFinite(raw.refundedTax) && raw.refundedTax >= 0
      ? Math.round(raw.refundedTax) : undefined,
    kind: isSelfTax
      ? 'self_tax'
      : isReserved
        ? 'reserved'
        : isLoan
          ? 'loan'
          : isSavings
            ? 'savings'
            : raw.kind === 'spend'
              ? 'spend'
              : undefined,
    category: isSelfTax ? 'self_tax' : isSavings ? 'savings' : raw.category,
    revenueEntryId:
      typeof raw.revenueEntryId === 'string' && raw.revenueEntryId
        ? raw.revenueEntryId
        : undefined,
    taxedAmount:
      !isSelfTax &&
      !isSavings &&
      !isReserved &&
      !isLoan &&
      typeof raw.taxedAmount === 'number' &&
      raw.taxedAmount > 0
        ? raw.taxedAmount
        : undefined,
    smsKey:
      typeof raw.smsKey === 'string' && raw.smsKey
        ? raw.smsKey
        : undefined,
    billId: !isSavings && !isSelfTax ? billId : undefined,
    billOccurrenceId: !isSavings && !isSelfTax ? billOccurrenceId : undefined,
  }
}

export function touch(data: AppData): AppData {
  return { ...data, updatedAt: new Date().toISOString() }
}
