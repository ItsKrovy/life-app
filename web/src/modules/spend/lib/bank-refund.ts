import { ProtocolError } from '@/lib/storage-protocol'
import { canRefundExpense, type AppData, type BankTransaction, type Expense } from '../types'
import { usedSavingsReceipts } from './finance-allocation'

export type BankRefundChange = {
  operationId: string
  debitId: string
  creditId: string
  linked: boolean
  expectedLinkedAt?: string
}

type RefundOption = { eligible: boolean; partner?: BankTransaction; linkedAt?: string }
type Link = NonNullable<AppData['bankRefundLinks']>[number]

export function isBankRefundRevision(value: unknown): value is string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false
  const iso = new Date(value).toISOString()
  return value === iso || value === iso.replace('.000Z', 'Z')
}

export function requireUnlinkedPurchase(data: AppData, row: Expense | undefined) {
  if (row?.smsKey && data.bankRefundLinks?.some(link => link.id === row.smsKey))
    throw new Error('Эхлээд буцаалтын холбоосыг салгана уу.')
}

function validAmount(amount: number) {
  const cents = Math.round(amount * 100)
  return Number.isSafeInteger(cents) && cents > 0 && cents / 100 === amount
}

// Relay order (and even SMS receive time on the same bank date) may be reversed.
function matches(debit: BankTransaction, credit: BankTransaction) {
  return debit.direction === 'expense' && credit.direction === 'income' &&
    credit.date >= debit.date && debit.amount === credit.amount && validAmount(debit.amount)
}

function eligiblePurchase(expense: Expense) {
  return canRefundExpense(expense) && !expense.financeAllocation && !expense.billId &&
    !expense.billLinkedExpense && !expense.revenueEntryId && !expense.selfTaxReceiptId &&
    typeof expense.id === 'string' && !expense.id.startsWith('pause-saving-') && !expense.refundAmount
}

function receiptClaims(data: AppData) {
  const blocked = usedSavingsReceipts(data)
  const bySms = new Map<string, Expense>()
  for (const flag of data.incomeBetFlags ?? []) if (flag.flagged) blocked.add(flag.id)
  for (const list of [data.expenses, ...data.archives.map(archive => archive.expenses)]) {
    for (const row of list) {
      const withdrawal = row.bet?.workflow?.withdrawalTransactionId
      if (withdrawal) blocked.add(withdrawal)
      if (!row.smsKey) continue
      if (bySms.has(row.smsKey) || !eligiblePurchase(row)) blocked.add(row.smsKey)
      bySms.set(row.smsKey, row)
    }
  }
  return { blocked, bySms }
}

/** Invalid or conflicting cached annotations must never create a refund. */
export function normalizeBankRefundLinks(data: AppData, raw: unknown): Link[] {
  if (!Array.isArray(raw) || !raw.length) return []
  const receipts = new Map(data.bankTransactions?.map(row => [row.id, row]))
  const { blocked, bySms } = receiptClaims(data)
  const links: Link[] = []
  for (const link of raw) {
    if (!isBankRefundRevision(link?.linkedAt)) continue
    const { id, creditId, linkedAt } = link
    const debit = receipts.get(id)
    const credit = receipts.get(creditId)
    if (!debit || !credit || !matches(debit, credit) || blocked.has(id) || blocked.has(creditId) ||
        bySms.has(creditId) || (bySms.has(id) && bySms.get(id)?.refundedAt !== linkedAt)) continue
    links.push({ id, creditId, linkedAt })
    blocked.add(id)
    blocked.add(creditId)
  }
  return links
}

/** One pass over the full ledger. Bank-only debits have no spending row to edit. */
export function bankRefundOptions(data: AppData): Map<string, RefundOption> {
  const { blocked, bySms } = receiptClaims(data)
  const receipts = new Map(data.bankTransactions?.map(row => [row.id, row]))
  const options = new Map<string, RefundOption>()
  for (const [id, row] of receipts) {
    const expense = bySms.get(id)
    options.set(id, { eligible: !blocked.has(id) && validAmount(row.amount) &&
      !expense?.refundedAt && !(row.direction === 'income' && expense) })
  }
  for (const { id, creditId, linkedAt } of data.bankRefundLinks ?? []) {
    const debit = receipts.get(id)
    const credit = receipts.get(creditId)
    if (!debit || !credit) continue
    options.set(id, { eligible: false, partner: credit, linkedAt })
    options.set(creditId, { eligible: false, partner: debit, linkedAt })
  }
  return options
}

export function refundCandidates(data: AppData, bankId: string): BankTransaction[] {
  const receipts = data.bankTransactions ?? []
  const row = receipts.find(receipt => receipt.id === bankId)
  const options = bankRefundOptions(data)
  if (!row || !options.get(bankId)?.eligible) return []
  return receipts.filter(other => options.get(other.id)?.eligible &&
    (row.direction === 'expense' ? matches(row, other) : matches(other, row)))
}

export function applyBankRefund(data: AppData, change: BankRefundChange, at: string): AppData {
  const { debitId, creditId, linked, expectedLinkedAt } = change
  const links = data.bankRefundLinks ?? []
  const prior = links.find(link => link.id === debitId)
  const debit = data.bankTransactions?.find(row => row.id === debitId)
  const credit = data.bankTransactions?.find(row => row.id === creditId)
  const options = bankRefundOptions(data)
  if (!debit || !credit || !matches(debit, credit) || (linked
    ? !options.get(debitId)?.eligible || !options.get(creditId)?.eligible || expectedLinkedAt != null
    : !prior || prior.creditId !== creditId || prior.linkedAt !== expectedLinkedAt)) {
    throw new ProtocolError(409, 'Эдгээр гүйлгээг холбох эсвэл холбоосыг салгах боломжгүй байна. Жагсаалтаа шинэчилнэ үү.')
  }

  // The SMS already reconciled cash. Only toggle the original purchase's spending mark.
  const patch = (row: Expense) => {
    if (row.smsKey !== debitId) return row
    if (linked) return { ...row, refundedAt: at }
    if (row.refundedAt !== prior?.linkedAt || row.refundAmount != null)
      throw new ProtocolError(409, 'Буцаалтын бүртгэл өөрчлөгдсөн байна. Жагсаалтаа шинэчилнэ үү.')
    const { refundedAt: _removed, ...purchase } = row
    return purchase
  }
  return {
    ...data,
    bankRefundLinks: linked ? [...links, { id: debitId, creditId, linkedAt: at }] : links.filter(link => link !== prior),
    expenses: data.expenses.map(patch),
    archives: data.archives.map(archive => archive.expenses.some(row => row.smsKey === debitId)
      ? { ...archive, expenses: archive.expenses.map(patch) } : archive),
  }
}
