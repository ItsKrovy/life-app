import { FlagBetDialog } from './BetTracker'
import { canFlagBet } from '../lib/bets'
import clsx from 'clsx'
import { format, parseISO } from 'date-fns'
import { ArrowDownLeft, Pencil, PiggyBank, RotateCcw, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DEFAULT_TIME_ZONE } from '@/lib/timezone'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  getCategory,
  getCategories,
  canRefundExpense,
  isRecoveryIncome,
  isRefundedExpense,
  isReservedExpense,
  isSavingsExpense,
  isSelfTaxExpense,
  isLoanPaymentExpense,
  type Expense,
  type BankTransaction,
} from '../types'
import { transactionRows } from '../lib/bank-ledger'
import { formatMoney } from '../lib/format'
import {
  useAppData,
  useSetIncomeBetFlag,
  useDeleteExpense,
  useMarkExpenseAsSavings,
  useSetExpenseRefunded,
  useSetIncomeRecovered,
} from '../hooks/useFinance'
import { ExpenseForm } from './ExpenseForm'
import { RefundDialog } from './RefundDialog'
import { ExpenseActionsMenu } from './ExpenseActionsMenu'

const bankTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
})

interface ExpenseListProps {
  expenses: Expense[]
  currency?: string
  limit?: number
  showFilters?: boolean
  readOnly?: boolean
  transactions?: BankTransaction[]
  editableIds?: Set<string>
}

export function ExpenseList({
  expenses,
  currency = 'MNT',
  limit,
  showFilters = false,
  readOnly = false,
  transactions,
  editableIds,
}: ExpenseListProps) {
  const { data: appData } = useAppData()
  const incomeBetFlags = appData?.incomeBetFlags
  const bankCategoryLabels = appData?.bankCategoryLabels
  const setIncomeBetFlag = useSetIncomeBetFlag()
  const [incomeBetError, setIncomeBetError] = useState('')
  const del = useDeleteExpense()
  const markAsSavings = useMarkExpenseAsSavings()
  const setRefunded = useSetExpenseRefunded()
  const setRecovered = useSetIncomeRecovered()
  const listCurrency = currency
  const [editing, setEditing] = useState<Expense | null>(null)
  const editReturnFocus = useRef<HTMLElement | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const deleteReturnFocus = useRef<HTMLElement | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string>('all')
  const [betExpenseId, setBetExpenseId] = useState<string | null>(null)
  const pendingBet = expenses.find((expense) => expense.id === betExpenseId)
  const [refundExpenseId, setRefundExpenseId] = useState<string | null>(null)
  const [openActionsId, setOpenActionsId] = useState<string | null>(null)
  const pendingRefund = expenses.find((expense) => expense.id === refundExpenseId)

  const rows = useMemo(() => transactionRows(expenses, transactions ?? [], incomeBetFlags, bankCategoryLabels),
    [expenses, transactions, incomeBetFlags, bankCategoryLabels])
  const filtered = useMemo(() => {
    let list = rows
    if (category !== 'all') {
      list = list.filter((e) => category === 'income' ? e.bank?.direction === 'income'
        : category === 'outgoing' ? e.bank?.direction !== 'income'
        : e.bank?.direction !== 'income' && e.category === category)
    }
    if (query.trim()) {
      const q = query.toLowerCase()
      list = list.filter(
        (e) =>
          e.note.toLowerCase().includes(q) ||
          (e.bank?.direction === 'income' ? `income${e.betIncome ? ' bet betting' : ''}`
            : e.bankOnly && !e.bankCategorized ? 'bank payment' : getCategory(e.category, appData?.settings).label.toLowerCase()).includes(q),
      )
    }
    if (limit) list = list.slice(0, limit)
    return list
  }, [rows, category, query, limit, appData?.settings])

  return (
    <div className="expense-list-wrap" ref={listRef} tabIndex={-1}>
      {incomeBetError && <p role="alert">{incomeBetError}</p>}
      {showFilters && (
        <div className="list-filters">
          <input
            type="search"
            aria-label="Search transactions"
            placeholder="Search notes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Filter transactions"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">All categories</option>
            {transactions && <option value="income">Income</option>}
            {transactions && <option value="outgoing">Money out</option>}
            {!(readOnly && transactions) && getCategories(appData?.settings).map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
        </div>
      )}
      {showFilters && !readOnly && (
        <p className="muted expense-refund-help">
          Turn on Recover for incoming money to offset spending and shorten recovery. Refund adds returned cash manually.
        </p>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p>{transactions ? 'No transactions found.' : 'No expenses yet.'}</p>
        </div>
      ) : (
        <ul className="expense-list">
          {filtered.map((e) => {
            const income = e.bank?.direction === 'income' || isRecoveryIncome(e)
            const category = getCategory(e.category, appData?.settings)
            const cat = income ? { label: 'Income', emoji: '↙', color: '#22c55e' }
              : e.bankOnly && !e.bankCategorized ? { ...category, label: 'Bank payment' } : category
            const rowReadOnly = readOnly || e.bankOnly || (editableIds && !editableIds.has(e.id))
            const reserved = isReservedExpense(e)
            const savings = isSavingsExpense(e)
            const selfTax = isSelfTaxExpense(e)
            const loanPayment = isLoanPaymentExpense(e)
            const refunded = isRefundedExpense(e)
            const recovered = isRecoveryIncome(e)
            const incomeBetEditable = !readOnly && income && Boolean(e.bank)
            const recoveryEditable = !readOnly && income && (!recovered || !editableIds || editableIds.has(e.id))
            return (
              <li
                key={e.bank ? `bank:${e.bank.id}` : e.id}
                className={clsx(
                  'expense-item',
                  (savings || income) && 'savings',
                  selfTax && 'self-tax',
                  refunded && 'refunded',
                  recovered && 'recovered',
                  rowReadOnly && !recoveryEditable && !incomeBetEditable && 'read-only',
                )}
              >
                <div
                  className="expense-cat-icon"
                  style={{ background: `${cat.color}22`, color: cat.color }}
                >
                  {cat.emoji}
                </div>
                <div className="expense-meta">
                  <div className="expense-title">
                    {e.note || cat.label}
                    {e.betIncome && <span className="self-tax-badge">Bet income</span>}
                    {e.bet && <span className="self-tax-badge">Bet · {e.bet.status} · {e.bet.odds}</span>}
                    {income && <span className="savings-badge">Income</span>}
                    {refunded && <span className="refund-badge">Refunded</span>}
                    {recovered && <span className="recovery-badge">Recover · Offsets spending</span>}
                    {reserved && <span className="savings-badge">Essential bill · Not spending</span>}
                    {e.billOccurrenceId && !reserved && <span className="self-tax-badge">Bill payment</span>}
                    {savings && (
                      <span className="savings-badge">Not spending</span>
                    )}
                    {selfTax && (
                      <span className="savings-badge">Not spending</span>
                    )}
                    {loanPayment && <span className="savings-badge">Loan payment · Not spending</span>}
                  </div>
                  <div className="expense-sub">
                    {e.bet
                      ? `Bet · ${e.bet.status === 'lost' ? 'lost stake counts as spending' : 'excluded from spending; cash remains deducted'}`
                      : recovered
                      ? 'Income · reduces spending and recovery days'
                      : refunded
                      ? `${cat.label} · excluded from spending totals`
                      : loanPayment
                      ? 'Loan repayment · excluded from spending totals'
                      : reserved
                      ? 'Reserved Fund · excluded from spending totals'
                      : selfTax
                      ? 'Self-tax · sent to savings'
                      : savings
                        ? 'Savings transfer · excluded from spending totals'
                        : cat.label}{' '}
                    · {format(parseISO(e.date), 'MMM d, yyyy')}
                    {e.bank && <>
                      {' · '}<time dateTime={e.bank.occurredAt}>{bankTime.format(new Date(e.bank.occurredAt))}</time>
                      <span className="expense-refund-receipt">Bank balance after: {formatMoney(e.bank.balance, currency, { precise: true })}</span>
                    </>}
                    {refunded && e.refundAmount != null && (
                      <span className="expense-refund-receipt">Received {formatMoney(e.refundAmount, currency)} · added to balance</span>
                    )}
                  </div>
                </div>
                <div className="expense-amount">
                  {income ? '+' : transactions ? '−' : ''}{formatMoney(e.bank?.amount ?? e.amount, currency, { precise: Boolean(e.bank) })}
                </div>
                {(!rowReadOnly || recoveryEditable || incomeBetEditable) && (
                  <ExpenseActionsMenu label={e.note || cat.label} open={openActionsId === e.id}
                    onOpenChange={(open) => setOpenActionsId(open ? e.id : null)}>
                    {!rowReadOnly && canFlagBet(e) && <button type="button" onClick={() => setBetExpenseId(e.id)}>{e.bet ? 'Edit bet / outcome' : 'Flag as bet'}</button>}
                    {incomeBetEditable && e.bank && <button type="button" role="switch" aria-checked={Boolean(e.betIncome)}
                      disabled={setIncomeBetFlag.isPending}
                      title="Label this income for reference only. Does not change any totals or bet outcomes."
                      onClick={() => {
                        setIncomeBetError('')
                        void setIncomeBetFlag.mutateAsync({ transactionId: e.bank!.id, flagged: !e.betIncome })
                          .catch((err) => setIncomeBetError(err instanceof Error ? err.message : 'Unable to save income label.'))
                      }}>{e.betIncome ? 'Remove bet income flag' : 'Flag as bet income'}</button>}
                    {recoveryEditable && e.bank && (
                      <button type="button" role="switch" aria-checked={recovered}
                        aria-label="Recover" className="expense-recover-action"
                        disabled={setRecovered.isPending}
                        title="Use this income to offset spending and recovery days. Your bank balance stays the same."
                        onClick={() => { void setRecovered.mutateAsync({ transactionId: e.bank!.id, recovered: !recovered }) }}>
                        <ArrowDownLeft size={16} />
                        <span>Recover</span>
                        <span className={clsx('expense-recover-switch', recovered && 'active')} aria-hidden="true"><i /></span>
                      </button>
                    )}
                    {!income && canRefundExpense(e) && (
                      <button
                        type="button"
                        className={clsx('refund-action', refunded && 'active')}
                        aria-label={`${refunded ? 'Edit refund' : 'Refund'}: ${e.note || cat.label}`}
                        title={refunded ? 'Edit or undo refund' : 'Record returned cash'}
                        disabled={setRefunded.isPending}
                        onClick={() => setRefundExpenseId(e.id)}
                      >
                        <RotateCcw size={15} />
                        <span>{refunded ? 'Edit or undo refund' : 'Refund'}</span>
                      </button>
                    )}
                    {!income && !savings && !selfTax && !loanPayment && !refunded && !recovered && !e.bet && (
                      <>
                        <button
                          type="button"
                          className="savings-action"
                          aria-label="Mark as savings"
                          title="Mark as savings"
                          disabled={markAsSavings.isPending || Boolean(e.billOccurrenceId)}
                          onClick={() => {
                            if (
                              confirm(
                                `Mark ${formatMoney(e.amount, listCurrency)} as savings? It will no longer count as spending.`,
                              )
                            ) {
                              void markAsSavings.mutateAsync(e.id)
                            }
                          }}
                        >
                          <PiggyBank size={15} />
                          <span>Mark as savings</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Edit"
                          title="Edit"
                          onClick={() => setEditing(e)}
                        >
                          <Pencil size={15} />
                          <span>Edit</span>
                        </button>
                      </>
                    )}
                    {!income && <button
                      type="button"
                      className="danger"
                      aria-label="Delete"
                      disabled={Boolean(e.billOccurrenceId)}
                      title={e.billOccurrenceId ? "Undo the payment in Bills before deleting this expense" : "Delete"}
                      onClick={() => {
                        setDeleteError('')
                        setPendingDelete(e)
                      }}
                    >
                      <Trash2 size={15} />
                      <span>Delete</span>
                    </button>}
                  </ExpenseActionsMenu>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }}>
        <DialogContent className="spend-module expense-dialog"
          onOpenAutoFocus={() => {
            // The menu has returned focus to its persistent row trigger.
            editReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            editReturnFocus.current?.focus({ preventScroll: true })
          }}>
          <DialogHeader>
            <DialogTitle>Edit expense</DialogTitle>
            <DialogDescription>Update this expense without leaving your place in the list.</DialogDescription>
          </DialogHeader>
          {editing && <ExpenseForm key={editing.id} initial={editing} compact onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>

      {pendingBet && !readOnly && <FlagBetDialog key={pendingBet.id} expense={pendingBet} onClose={() => setBetExpenseId(null)} />}

      {pendingRefund && !readOnly && (
        <RefundDialog key={pendingRefund.id} expense={pendingRefund} currency={currency}
          pending={setRefunded.isPending} onClose={() => setRefundExpenseId(null)}
          onSave={async (amount) => { await setRefunded.mutateAsync({ id: pendingRefund.id, refunded: true, amount }) }}
          onUndo={async () => { await setRefunded.mutateAsync({ id: pendingRefund.id, refunded: false }) }} />
      )}

      <Dialog open={pendingDelete !== null} onOpenChange={(open) => {
        if (!open && !del.isPending) setPendingDelete(null)
      }}>
        <DialogContent className="spend-module expense-dialog" showCloseButton={false}
          onOpenAutoFocus={() => {
            deleteReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const previous = deleteReturnFocus.current
            const target = previous?.isConnected ? previous : listRef.current
            target?.focus({ preventScroll: true })
          }}>
          {pendingDelete && <>
            <DialogHeader>
              <DialogTitle>{isSavingsExpense(pendingDelete) ? 'Remove savings reminder?' : isSelfTaxExpense(pendingDelete) ? 'Delete historical transfer?' : 'Delete expense?'}</DialogTitle>
              <DialogDescription>
                {formatMoney(pendingDelete.amount, listCurrency)}{pendingDelete.note ? ` · ${pendingDelete.note}` : ''}.
                {isSavingsExpense(pendingDelete) && ' For the current cycle, this turns off the savings transfer.'}
                {pendingDelete.smsKey && ' The original SMS will remain under Bank receipts.'}
              </DialogDescription>
            </DialogHeader>
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={del.isPending} onClick={() => setPendingDelete(null)}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={del.isPending} onClick={() => {
                setDeleteError('')
                void del.mutateAsync({ id: pendingDelete.id })
                  .then(() => setPendingDelete(null))
                  .catch((error: unknown) => setDeleteError(error instanceof Error ? error.message : 'Could not delete expense.'))
              }}>
                {del.isPending ? 'Deleting…' : 'Delete'}
              </Button>
            </DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  )
}
