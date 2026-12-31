export type CategoryId = string

export type ExpenseKind = 'spend' | 'savings' | 'self_tax' | 'reserved' | 'loan' | 'recovery'

export interface Category {
  id: CategoryId
  label: string
  emoji: string
  color: string
  /** Literal fragments to match against incoming bank SMS remarks. */
  smsRemarks?: string[]
  quickCommandAliases?: string[]
}

export type BetStatus = 'pending' | 'won' | 'lost'

export interface BetSession {
  id: string
  stake: number
  status: BetStatus
  /** Gross payout including the returned stake. */
  payout?: number
  createdAt: string
  settledAt?: string
}

export interface ExpenseBet {
  odds: number
  /** The source wager's outcome controls the original expense classification. */
  status: BetStatus
  updatedAt: string
  workflow?: {
    sessions: BetSession[]
    withdrawalRequestedAt?: string
    withdrawalTransactionId?: string
    withdrawalConfirmedAt?: string
  }
}

export interface Expense {
  id: string
  amount: number
  category: CategoryId
  note: string
  date: string // yyyy-MM-dd
  createdAt: string // ISO
  /** Betting outcomes and links are annotations on the original bank outflow. */
  bet?: ExpenseBet
  /** Revision of an income recovery mark. Cash is already included in the bank balance. */
  recoveredAt?: string
  /** Returned purchase: excluded from spending while the original payment stays in history. */
  refundedAt?: string
  /** Legacy self-tax reversal metadata, retained for history only. */
  refundedTax?: number
  /** Actual cash received, entered manually. Missing on older refund marks. */
  refundAmount?: number
  /** Local calendar date the returned cash was recorded (yyyy-MM-dd). */
  refundReceivedOn?: string
  /** Stable revision timestamp shared by client/server action-log generation. */
  refundUpdatedAt?: string
  /** Default spend. Savings transfers show in history but are excluded from spending totals. */
  kind?: ExpenseKind
  /** Revenue entry this savings transfer was created from. */
  revenueEntryId?: string
  /** Stable monthly confirmation receipt; also joins a later bank SMS. */
  selfTaxReceiptId?: string
  /** Legacy settled pot metadata, retained for historical receipts. */
  selfTaxSettled?: number
  /**
   * Legacy spend amount collected before self-tax was retired.
   */
  taxedAmount?: number
  /** Stable id from a bank SMS so MacroDroid retries do not double-log. */
  smsKey?: string
  /** Manual payment made outside the tracked account. Omitted for normal debits. */
  differentSource?: boolean
  /** Essential bill this charge drew from the reserved fund. */
  /** Existing expense manually linked to a bill; keep it when undoing payment. */
  billLinkedExpense?: boolean
  billLinkOperationId?: string
  /** A recorded allocation to an account or loan. The bank receipt is unchanged. */
  financeAllocation?: {
    operationId: string
    targetId: string
    kind: 'savings' | 'loan'
    /** Cash already charged in the spending window before the classification changed. */
    countedCashAmount?: number
  }
  billId?: string
  /** JSON of [billId, dueDate] for schedules or [billId, "hourly", expenseId] for refills. */
  billOccurrenceId?: string
}

export type SetupMode = 'balance' | 'daily_default'

export interface Budget {
  /** Soft daily cap — going way over is “disastrous”. 0 = not set. */
  dailyLimit: number
  /** Optional monthly ceiling (defaults to dailyLimit × days in month in UI). */
  monthlyLimit?: number
  updatedAt: string
}

/** One current-balance snapshot for a survival window. */
export interface RevenueEntry {
  id: string
  amount: number
  /** Bank balance when the cycle opened, before later reconciliation changes amount. */
  openingBalance?: number
  /** Take-home pay for this cycle, separate from the opening bank balance. */
  income?: number
  /** When this balance was recorded (yyyy-MM-dd). */
  receivedOn: string
  createdAt: string
}

/**
 * Current balance and the boundary of its spending window.
 * The latest in-cycle bank receipt supersedes the manual opening for live cash.
 */
export interface RevenueConfig {
  /**
   * Day-of-month payday (1–31). Also used to infer the boundary when
   * `endDate` is missing on older documents.
   */
  payday: number
  entries: RevenueEntry[]
  /** Payday boundary or inclusive custom end date (yyyy-MM-dd). */
  endDate?: string
  /**
   * Expenses on/after this date (yyyy-MM-dd) count against the balance.
   * Set to the earliest existing expense when you first save a balance so
   * spendings logged before the balance entry are not ignored.
   */
  spendFrom?: string
  setupMode?: SetupMode
  /** Reserve a percent of the current balance for a savings transfer this cycle. */
  saveThisMonth?: boolean
  /** Percent of earnings to reserve. Defaults to 10. */
  savePercent?: number
  /**
   * Older cycles stored a flat savings amount here. It is not applied;
   * the transfer is `savePercent` of the balance.
   */
  saveMinAmount?: number
  /**
   * Self-tax sent to savings when this cycle started.
   * Deducted from spendable; not counted as daily spend.
   */
  selfTaxDeducted?: number
  /** Legacy unpaid obligation. Ignored for live documents. */
  selfTaxDue?: number
  /**
   * Cash to still have on the account at the end date.
   * Held out of leftover / survival / recovery math — not a spend or transfer.
   */
  paydayKeep?: number
  /**
   * Spend already taken out of the planning pot before this window.
   * Set when the live window is reset from remaining cash so leftover
   * and recovery restart without changing the original cycle balance.
   */
  absorbedSpend?: number
  /**
   * ISO timestamp. Live-window spend math ignores expenses created before
   * this, so same-day overspend after a reset does not count twice.
   */
  countSpendAfter?: string
  /** Original planning settings before the first live-window reset. */
  windowBeforeReset?: {
    spendFrom: string
    paydayKeep?: number
    dailyLimit: number
  }
}

export interface AppSettings {
  currency: string
  /** Spend category overrides and custom categories. System transfers stay fixed. */
  categories?: Category[]
  /**
   * When false, bank debits and the add-expense form skip creating expenses.
   * The bank ledger and daily cash allowance still follow incoming receipts.
   */
  trackingEnabled?: boolean
  /**
   * Bank SMS sender to read on “Refresh balance” (name or number, e.g. GolomtBank).
   * The phone matches inbox address against this string.
   */
  smsSender?: string
}

/** Legacy document field. Live documents keep this inert for older clients. */
export interface SelfTax {
  /** Historical unpaid amount; always zero for live documents. */
  accrued: number
  /** Historical rate; always zero for live documents. */
  rate: number
}

/**
 * A pending loan payment reminder.
 * Never deducted from spendable / daily limit — warnings and tips only.
 */
export interface Loan {
  id: string
  amount: number
  /** Inclusive due date (yyyy-MM-dd). */
  dueDate: string
  /** Optional label, e.g. "Car loan". */
  note: string
  createdAt: string
  /** ISO timestamp when this loan was settled, including older settled reminders. */
  paidAt?: string
  updatedAt?: string
  /** Calendar days before the due date to show an in-app reminder. Null disables early reminders. */
  reminderDays?: number | null
  payments?: LoanPayment[]
}

export interface LoanPayment {
  id: string
  amount: number
  date: string
  expenseId?: string
}

/**
 * A side “saving for” goal (e.g. 2nd monitor).
 * Never deducted from spendable / daily limit. Hidden while a loan is pending.
 */
export interface Wish {
  id: string
  /** What you want to buy, e.g. "2nd monitor". */
  name: string
  amount: number
  createdAt: string
  /** Track before other wishes. Missing on older goals means no priority. */
  priority?: boolean
  /** ISO timestamp when marked bought. Omitted while active. */
  boughtAt?: string
}

/**
 * One closed spend cycle, snapshotted when a new current balance is set.
 * Live totals never read this — it is history only.
 */
export interface CycleArchive {
  id: string
  archivedAt: string
  expenses: Expense[]
  revenue: RevenueConfig
  /** Pending loans that were dropped when the cycle closed. */
  loans: Loan[]
  selfTax: SelfTax
  budget: Budget
}

/** Immutable bank receipt. Separate from the spending budget and cycle resets. */
export interface BankTransaction {
  id: string // stable SMS key
  direction: 'income' | 'expense'
  amount: number
  balance: number // bank-reported balance after this transaction, including cents
  date: string // bank calendar date, yyyy-MM-dd
  occurredAt: string // phone SMS timestamp, or receipt time for legacy relays
  recordedAt: string
  /** Increase in the lifetime missing total when this receipt reconciled the live budget. */
  missingAmount?: number
  /** Inbox refresh reads can differ slightly from automatic relay timestamps. */
  viaBalanceRefresh?: true
  /** Receipt order breaks ties when a relay supplies only second precision. */
  sequence?: number
  note: string
}

/** Last bank-reported balance through a calendar day; never a cycle estimate. */
export interface DailyBankBalance {
  id: string // yyyy-MM-dd
  balance: number
  transactionId: string
  observedOn: string
  observedAt: string
  recordedAt: string
}

export type PauseSavingsHold = {
  id: string
  accountId: string
  amount: number
  createdAt: string
} & (
  | { status: 'pending' | 'cancelled' }
  | { status: 'recording' | 'done'; date: string; receiptId?: string }
)

/** Full document persisted to Postgres (and cached locally). */
export interface AppData {
  /** Server-owned, single TDB → Golomt handover. */
  bankSwitch?: import('./lib/bank-switch').BankSwitch
  version: 1
  /** Lifetime unlogged deductions discovered when reconciling bank SMS balances. */
  missingAmounts: number
  expenses: Expense[]
  /** User labels are separate from immutable bank receipts. False retains an unflag revision for sync. */
  incomeBetFlags?: { id: string; flagged: boolean; updatedAt: string }[]
  bankCategoryLabels?: { id: string; category: CategoryId }[]
  /** Full bank reversals. The debit receipt ID is independent of spending tracking. */
  bankRefundLinks?: { id: string; creditId: string; linkedAt: string }[]
  bankTransactions?: BankTransaction[]
  dailyBalances?: DailyBankBalance[]
  /** Server-owned reservations and confirmation receipts for the pause flow. */
  pauseSavings?: PauseSavingsHold[]
  budget: Budget
  settings: AppSettings
  revenue: RevenueConfig
  selfTax: SelfTax
  loans: Loan[]
  wishes: Wish[]
  archives: CycleArchive[]
  /**
   * SMS keys seen while a cycle was closed (end date passed).
   * MacroDroid retries must not replay those as a new cycle's spend.
   */
  seenSmsKeys?: string[]
  updatedAt: string
}

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'error' | 'offline' | 'conflict'

/** No implicit daily cap — the user must set a balance or a default amount. */
export const DEFAULT_DAILY_LIMIT = 0
export const DEFAULT_CURRENCY = 'MNT'
export const DEFAULT_PAYDAY = 22
export const DEFAULT_SAVE_PERCENT = 10

export function isTrackingEnabled(
  settings?: Pick<AppSettings, 'trackingEnabled'> | null,
): boolean {
  return settings?.trackingEnabled !== false
}

export const CATEGORIES: Category[] = [
  { id: 'food', label: 'Хоол, ундаа', emoji: '🍔', color: '#f97316' },
  { id: 'transport', label: 'Унаа', emoji: '🚗', color: '#3b82f6' },
  { id: 'shopping', label: 'Худалдан авалт', emoji: '🛍️', color: '#ec4899' },
  { id: 'bills', label: 'Төлбөрүүд', emoji: '📄', color: '#8b5cf6' },
  { id: 'entertainment', label: 'Үзвэр, зугаа', emoji: '🎬', color: '#14b8a6' },
  { id: 'health', label: 'Эрүүл мэнд', emoji: '💊', color: '#ef4444' },
  { id: 'savings', label: 'Хадгаламж', emoji: '🏦', color: '#22c55e' },
  { id: 'self_tax', label: 'Өөрийн хуримтлал', emoji: '⚡', color: '#f59e0b' },
  { id: 'other', label: 'Бусад', emoji: '📦', color: '#64748b' },
]

/** Categories for purchases. Transfer categories are reserved for bank and historical rows. */
export const SPEND_CATEGORIES: Category[] = CATEGORIES.filter(
  (c) => c.id !== 'savings' && c.id !== 'self_tax',
)

export function getCategories(settings?: Pick<AppSettings, 'categories'>): Category[] {
  const configured = settings?.categories ?? []
  return [
    ...CATEGORIES.map((category) => category.id === 'savings' || category.id === 'self_tax'
      ? category
      : configured.find((item) => item.id === category.id) ?? category),
    ...configured.filter((category) => !CATEGORIES.some((item) => item.id === category.id)),
  ]
}

export function getSpendCategories(settings?: Pick<AppSettings, 'categories'>): Category[] {
  return getCategories(settings).filter((category) => category.id !== 'savings' && category.id !== 'self_tax')
}

export function getCategory(id: CategoryId, settings?: Pick<AppSettings, 'categories'>): Category {
  return getCategories(settings).find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1]!
}

export function isSavingsExpense(e: Pick<Expense, 'kind' | 'category'>): boolean {
  return e.kind === 'savings' || e.category === 'savings'
}

export function isSelfTaxExpense(e: Pick<Expense, 'kind' | 'category'>): boolean {
  return e.kind === 'self_tax' || e.category === 'self_tax'
}

export function isLoanPaymentExpense(e: Pick<Expense, 'kind'>): boolean {
  return e.kind === 'loan'
}

/** An SMS receipt always belongs to the tracked account. */
export function usesDifferentSource(e: Expense): boolean {
  return !e.smsKey && e.differentSource === true
}

export function canEditExpenseSource(e: Expense): boolean {
  return !e.smsKey && !e.revenueEntryId && !e.financeAllocation && !e.bet && !e.refundedAt &&
    !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e) && !isRecoveryIncome(e)
}

/** Essential-bill charges are excluded from the daily limit. */
export function isReservedExpense(e: Pick<Expense, 'kind'>): boolean {
  return e.kind === 'reserved'
}

export function isRefundedExpense(e: Pick<Expense, 'refundedAt'>): boolean {
  return Boolean(e.refundedAt)
}

/** A bank income selected to offset spending and recovery deficits. */
export function isRecoveryIncome(e: Pick<Expense, 'kind'>): boolean {
  return e.kind === 'recovery'
}

/** Transfers and bill receipts have their own reversal flows. */
export function canRefundExpense(e: Expense): boolean {
  return !e.bet && !isRecoveryIncome(e) && !isSavingsExpense(e) && !isSelfTaxExpense(e) &&
    !isLoanPaymentExpense(e) && !isReservedExpense(e) && !e.billOccurrenceId
}

export function createDefaultAppData(): AppData {
  return {
    version: 1,
    missingAmounts: 0,
    expenses: [],
    budget: {
      dailyLimit: DEFAULT_DAILY_LIMIT,
      updatedAt: new Date().toISOString(),
    },
    settings: {
      currency: DEFAULT_CURRENCY,
      trackingEnabled: true,
    },
    revenue: {
      payday: DEFAULT_PAYDAY,
      entries: [],
      saveThisMonth: false,
      savePercent: DEFAULT_SAVE_PERCENT,
    },
    selfTax: {
      accrued: 0,
      rate: 0,
    },
    loans: [],
    wishes: [],
    archives: [],
    updatedAt: new Date().toISOString(),
  }
}
