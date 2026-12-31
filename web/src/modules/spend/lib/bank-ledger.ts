import { isRecoveryIncome, type AppData, type BankTransaction, type DailyBankBalance, type Expense } from '../types'

export function validBankDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
}

export function compareBankTransactions(a: BankTransaction, b: BankTransaction): number {
  return a.date.localeCompare(b.date) || a.occurredAt.localeCompare(b.occurredAt) ||
    (a.sequence ?? 0) - (b.sequence ?? 0) || a.id.localeCompare(b.id)
}

/** Only explicit proceeds, never an ambiguous credit, lender name or loan repayment. */
export function isLoanDisbursement(note: string): boolean {
  return /(?:^|[^\p{L}])(?:loan\s+(?:disbursement|proceeds|disbursed)|зээл(?:ийн)?\s+олголт|зээл\s+олгов|zeel(?:iin)?\s+olgolt)(?:$|[^\p{L}])/iu.test(note)
}

export function normalizeBankTransactions(raw: unknown): BankTransaction[] {
  if (!Array.isArray(raw)) return []
  const rows = new Map<string, BankTransaction>()
  for (const row of raw) {
    if (!row || typeof row.id !== 'string' || !row.id ||
      !['income', 'expense'].includes(row.direction) || !validBankDate(row.date) ||
      !Number.isFinite(row.amount) || row.amount <= 0 || !Number.isFinite(row.balance) ||
      typeof row.occurredAt !== 'string' || !Number.isFinite(Date.parse(row.occurredAt)) ||
      typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt))) continue
    rows.set(row.id, { id: row.id, direction: row.direction, amount: row.amount,
      balance: row.balance, date: row.date, occurredAt: new Date(row.occurredAt).toISOString(),
      recordedAt: row.recordedAt, sequence: Number.isSafeInteger(row.sequence) && row.sequence >= 0 ? row.sequence : 0,
      ...(Number.isSafeInteger(row.missingAmount) && row.missingAmount > 0 ? { missingAmount: row.missingAmount } : {}),
      ...(row.viaBalanceRefresh === true ? { viaBalanceRefresh: true } : {}),
      note: typeof row.note === 'string' ? row.note : '' })
  }
  return [...rows.values()].sort((a, b) => compareBankTransactions(b, a))
}

export function normalizeDailyBalances(raw: unknown): DailyBankBalance[] {
  if (!Array.isArray(raw)) return []
  const rows = new Map<string, DailyBankBalance>()
  for (const row of raw) {
    if (!row || !validBankDate(row.id) || !Number.isFinite(row.balance) ||
      typeof row.transactionId !== 'string' || !row.transactionId ||
      !validBankDate(row.observedOn) || row.observedOn > row.id ||
      typeof row.observedAt !== 'string' || !Number.isFinite(Date.parse(row.observedAt)) ||
      typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt))) continue
    rows.set(row.id, { id: row.id, balance: row.balance, transactionId: row.transactionId,
      observedOn: row.observedOn, observedAt: row.observedAt, recordedAt: row.recordedAt })
  }
  return [...rows.values()].sort((a, b) => b.id.localeCompare(a.id))
}

/** Run on writes only. Repair carried days after delayed SMS delivery, in one pass. */
export function refreshDailyBalances(
  transactions: BankTransaction[], previous: DailyBankBalance[], recordedAt: string, extraDate?: string,
): DailyBankBalance[] {
  const ordered = [...transactions].sort(compareBankTransactions)
  const existing = new Map(previous.map(row => [row.id, row]))
  const dates = new Set([...existing.keys(), ...ordered.map(row => row.date)])
  if (extraDate) dates.add(extraDate)
  let index = 0
  let latest: BankTransaction | undefined
  const rows: DailyBankBalance[] = []
  for (const date of [...dates].sort()) {
    while (index < ordered.length && ordered[index]!.date <= date) latest = ordered[index++]!
    const prior = existing.get(date)
    // Carried switch observations are cash only, never ledger movements.
    if (prior?.transactionId.startsWith('bank-switch:') && (!latest || prior.observedAt > latest.occurredAt)) {
      rows.push(prior)
      continue
    }
    if (!latest) {
      if (prior) rows.push(prior)
      continue
    }
    rows.push(prior?.transactionId === latest.id && prior.balance === latest.balance ? prior : {
      id: date, balance: latest.balance, transactionId: latest.id,
      observedOn: latest.date, observedAt: latest.occurredAt, recordedAt,
    })
  }
  return rows.reverse()
}

/** Morning cron records yesterday, excluding any SMS from this morning. Retry is a no-op. */
export function recordDailyBankBalance(data: AppData, date: string, instant: Date): AppData {
  const previous = data.dailyBalances ?? []
  const observation = bankBalanceOn(data, date)
  if (observation?.transactionId.startsWith('bank-switch:')) {
    if (previous.some(row => row.id === date)) return data
    const row = { ...observation, id: date, recordedAt: instant.toISOString() }
    return { ...data, dailyBalances: [row, ...previous].sort((a, b) => b.id.localeCompare(a.id)) }
  }
  const dailyBalances = refreshDailyBalances(data.bankTransactions ?? [], previous, instant.toISOString(), date)
  if (dailyBalances.length === previous.length && dailyBalances.every((row, i) => row === previous[i])) return data
  return { ...data, dailyBalances }
}

export type BankHistory = Pick<AppData, 'bankTransactions' | 'dailyBalances' | 'bankSwitch' | 'bankRefundLinks'>

/** Both lists are sorted newest first. A missing or stale daily cache must not hide a newer receipt. */
export function bankBalanceOn(data: BankHistory, date: string): DailyBankBalance | null {
  const latest = ledgerBalanceOn(data, date)
  const state = data.bankSwitch
  const incoming = state?.incoming
  if (state?.status !== 'completed' || !incoming || date < incoming.date ||
      (latest && latest.observedAt > incoming.occurredAt)) return latest
  return { id: incoming.date, transactionId: 'bank-switch:' + state.id, balance: incoming.balance,
    observedOn: incoming.date, observedAt: incoming.occurredAt, recordedAt: state.confirmedAt! }
}

/** The bank switch supplies actual cash, never a new starting point for the spending plan. */
export function ledgerBalanceOn(data: BankHistory, date: string): DailyBankBalance | null {
  const cached = data.dailyBalances?.find(row => row.id <= date && !row.transactionId.startsWith('bank-switch:'))
  const receipt = data.bankTransactions?.find(row => row.date <= date)
  if (!receipt) return cached ?? null
  if (cached) {
    if (cached.transactionId === receipt.id && cached.balance === receipt.balance) return cached
    if (cached.observedOn > receipt.date || (cached.observedOn === receipt.date &&
      Date.parse(cached.observedAt) > Date.parse(receipt.occurredAt))) return cached
  }
  return {
    id: receipt.date, transactionId: receipt.id, balance: receipt.balance,
    observedOn: receipt.date, observedAt: receipt.occurredAt, recordedAt: receipt.recordedAt,
  }
}

export type TransactionRow = Expense & { bank?: BankTransaction; bankOnly?: boolean; bankCategorized?: boolean; betIncome?: boolean }

/** Join bank receipts to editable spending rows without showing a debit twice. */
export function transactionRows(
  expenses: Expense[], transactions: BankTransaction[], flags: AppData['incomeBetFlags'] = [],
  categoryLabels: AppData['bankCategoryLabels'] = [],
): TransactionRow[] {
  const flaggedIncome = new Set(flags.filter((flag) => flag.flagged).map((flag) => flag.id))
  const bySms = new Map(expenses.filter(row => row.smsKey).map(row => [row.smsKey!, row]))
  const bankKeys = new Set(transactions.map(row => row.id))
  const categories = new Map(categoryLabels.map(row => [row.id, row.category]))
  const rows: TransactionRow[] = [
    ...transactions.map(bank => {
      const match = bySms.get(bank.id)
      const expense = bank.direction === 'expense' || (match && isRecoveryIncome(match)) ? match : undefined
      const bankCategory = bank.direction === 'expense' ? categories.get(bank.id) : undefined
      return { ...(expense ?? { id: bank.id, amount: bank.amount, category: bankCategory ?? 'other',
        note: bank.note, date: bank.date }),
        createdAt: bank.occurredAt,
        bank, bankOnly: !expense, ...(!expense && bankCategory ? { bankCategorized: true } : {}),
        betIncome: bank.direction === 'income' && flaggedIncome.has(bank.id) }
    }),
    ...expenses.filter(row => !row.smsKey || !bankKeys.has(row.smsKey)),
  ]
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) ||
    (b.bank?.sequence ?? 0) - (a.bank?.sequence ?? 0))
}
