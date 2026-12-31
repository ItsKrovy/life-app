import clsx from 'clsx'
import { format, parseISO } from 'date-fns'
import { ArrowDownLeft, Landmark, Link2, Pencil, PiggyBank, RotateCcw, Trash2, Unlink2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { ExpenseAllocationDialog } from '@/modules/loans/expense-allocation-dialog'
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
  usesDifferentSource,
  type Expense,
  type BankTransaction,
} from '../types'
import { canAllocateExpense, usedSavingsReceipts } from '../lib/finance-allocation'
import { transactionRows } from '../lib/bank-ledger'
import { bankRefundOptions } from '../lib/bank-refund'
import { formatMoney } from '../lib/format'
import {
  useAppData,
  useDeleteExpense,
  useSetExpenseRefunded,
  useSetIncomeRecovered,
} from '../hooks/useFinance'
import { ExpenseForm } from './ExpenseForm'
import { RefundDialog } from './RefundDialog'
import { BankRefundDialog, type BankRefundSelection } from './BankRefundDialog'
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
  const bankCategoryLabels = appData?.bankCategoryLabels
  const del = useDeleteExpense()
  const setRefunded = useSetExpenseRefunded()
  const setRecovered = useSetIncomeRecovered()
  const listCurrency = currency
  const [allocation, setAllocation] = useState<{ kind: "savings" | "loan"; expense: Pick<Expense, "id" | "amount" | "date"> } | null>(null)
  const [editing, setEditing] = useState<Expense | null>(null)
  const editReturnFocus = useRef<HTMLElement | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const deleteReturnFocus = useRef<HTMLElement | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string>('all')
  const [refundExpenseId, setRefundExpenseId] = useState<string | null>(null)
  const [bankRefund, setBankRefund] = useState<BankRefundSelection | null>(null)
  const [openActionsId, setOpenActionsId] = useState<string | null>(null)
  const pendingRefund = expenses.find((expense) => expense.id === refundExpenseId)
  const usedReceipts = usedSavingsReceipts(appData)
  const refunds = useMemo(() => transactions && bankRefundOptions(appData), [appData, transactions])

  const rows = useMemo(() => transactionRows(expenses, transactions ?? [], [], bankCategoryLabels),
    [expenses, transactions, bankCategoryLabels])
  const filtered = useMemo(() => {
    let list = rows
    if (category !== 'all') {
      list = list.filter((e) => category === 'income' ? e.bank?.direction === 'income'
        : category === 'outgoing' ? e.bank?.direction !== 'income'
        : e.bank?.direction !== 'income' && e.category === category)
    }
    if (query.trim()) {
      const q = query.trim().toLowerCase()
      list = list.filter(e => {
        const partner = e.bank && refunds?.get(e.bank.id)?.partner
        return e.note.toLowerCase().includes(q) || partner?.note.toLowerCase().includes(q) ||
          ((partner || isRefundedExpense(e)) && 'буцаалт буцаасан'.includes(q)) ||
          (e.bank?.direction === 'income' ? 'орлого income'
            : e.bankOnly && !e.bankCategorized ? 'банкны төлбөр' : getCategory(e.category, appData?.settings).label.toLowerCase()).includes(q)
      })
    }
    if (limit) list = list.slice(0, limit)
    return list
  }, [rows, category, query, limit, appData?.settings, refunds])

  return (
    <div className="expense-list-wrap" ref={listRef} tabIndex={-1}>
      {showFilters && (
        <div className="list-filters">
          <input
            type="search"
            aria-label="Хайлтын гүйлгээ"
            placeholder="Хайлтын тэмдэглэл…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Гүйлгээний ангилал"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">Бүх ангилал</option>
            {transactions && <option value="income">Орлого</option>}
            {transactions && <option value="outgoing">Мөнгө гарсан</option>}
            {!(readOnly && transactions) && getCategories(appData?.settings).map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
        </div>
      )}
      {showFilters && !readOnly && (
        <p className="muted expense-refund-help">
          Буцаалтын SMS ирсэн бол төлбөр эсвэл орлогын ⋯ цэснээс «Буцаалттай холбох…» гэдгийг сонгоно уу.
          Дансанд орсон мөнгийг гараар дахин нэмэх шаардлагагүй.
        </p>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p>{transactions ? 'Арилжаа олдоогүй.' : 'Одоохондоо зардал байхгүй.'}</p>
        </div>
      ) : (
        <ul className="expense-list">
          {filtered.map((e) => {
            const income = e.bank?.direction === 'income' || isRecoveryIncome(e)
            const refund = e.bank && refunds?.get(e.bank.id)
            const partner = refund?.partner
            const bankAction = !readOnly && (refund?.eligible || partner) ? e.bank : undefined
            const category = getCategory(e.category, appData?.settings)
            const cat = income ? { label: partner ? 'Буцаалт' : 'Орлого', emoji: '↙', color: '#22c55e' }
              : e.bankOnly && !e.bankCategorized ? { ...category, label: 'Банкны төлбөр' } : category
            const rowReadOnly = readOnly || e.bankOnly || Boolean(partner) || (editableIds && !editableIds.has(e.id))
            const amount = e.bank?.amount ?? e.amount
            const canAllocate = !readOnly && !e.bankOnly && !income && !partner
            const toSavings = canAllocate && currency === 'MNT' && canAllocateExpense({ ...e, amount }, 'savings', usedReceipts)
            const toLoan = canAllocate && canAllocateExpense({ ...e, amount }, 'loan', usedReceipts)
            const allocated = e.financeAllocation
            const openAllocation = (kind: "savings" | "loan") => setAllocation({ kind, expense: { id: e.id, amount, date: e.date } })
            const reserved = isReservedExpense(e)
            const external = usesDifferentSource(e)
            const savings = isSavingsExpense(e)
            const selfTax = isSelfTaxExpense(e)
            const loanPayment = isLoanPaymentExpense(e)
            const refunded = isRefundedExpense(e) || Boolean(!income && partner)
            const recovered = isRecoveryIncome(e)
            const recoveryEditable = !readOnly && income && !partner && (!recovered || !editableIds || editableIds.has(e.id))
            return (
              <li
                key={e.bank ? `bank:${e.bank.id}` : e.id}
                className={clsx(
                  'expense-item',
                  (savings || income) && 'savings',
                  selfTax && 'self-tax',
                  refunded && 'refunded',
                  recovered && 'recovered',
                  rowReadOnly && !recoveryEditable && !bankAction && 'read-only',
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
                    {income && <span className="savings-badge">{cat.label}</span>}
                    {refunded && <span className="refund-badge">Буцаасан</span>}
                    {recovered && <span className="recovery-badge">Боломж авах · Зардлыг нөхөх</span>}
                    {external && <span className="savings-badge">Өөр эх үүсвэрээс төлсөн</span>}
                    {reserved && !external && <span className="savings-badge">Шаардлагатай төлбөр · зарцуулалтгүй</span>}
                    {e.billOccurrenceId && (!reserved || external) && <span className="self-tax-badge">Төлбөр төлөлт</span>}
                    {savings && (
                      <span className="savings-badge">{allocated ? "Хадгаламжид бүртгэсэн" : "Хадгаламжийн шилжүүлэг"}</span>
                    )}
                    {selfTax && (
                      <span className="savings-badge">Хэрэглээгүй</span>
                    )}
                    {loanPayment && <span className="savings-badge">Зээлийн төлөлт{allocated ? " · Бүртгэсэн" : ""}</span>}
                  </div>
                  <div className="expense-sub">
                    {recovered
                      ? 'Орлого · зардал, нөхөн сэргээх өдрүүдийг бууруулдаг'
                      : refunded || (!readOnly && e.bankOnly && !income)
                      ? `${cat.label} · нийт зарлагад ороогүй`
                      : loanPayment
                      ? 'Зээлийн нөхөн төлбөр · зардал нийлбэрээс хасагдсан'
                      : reserved && !external
                      ? 'Нөөц сан · зарцуулалтын нийт дүнгээс хасагдсан'
                      : selfTax
                      ? 'Өөрийгөө татваруулж · хадгаламжид илгээсэн'
                      : savings
                        ? 'Санхүүжилтийн шилжүүлэлт · зарлагын нийт дүнгээс хасагдсан'
                        : cat.label}{' '}
                    · {format(parseISO(e.date), "yyyy.MM.dd")}
                    {e.bank && <>
                      {' · '}<time dateTime={e.bank.occurredAt}>{bankTime.format(new Date(e.bank.occurredAt))}</time>
                      <span className="expense-refund-receipt">Тухай үеийн үлдэгдэл: {formatMoney(e.bank.balance, currency, { precise: true })}</span>
                    </>}
                    {partner && (
                      <span className="expense-refund-receipt">
                        {income ? 'Анхны төлбөр' : 'Буцаалт'} · {partner.note || (income ? 'Банкны зарлага' : 'Банкны орлого')}
                        {' · '}{partner.date} · {bankTime.format(new Date(partner.occurredAt))}
                      </span>
                    )}
                    {refunded && e.refundAmount != null && (
                      <span className="expense-refund-receipt">Буцаан авсан {formatMoney(e.refundAmount, currency)} · {external ? 'дансны үлдэгдэл өөрчлөгдөөгүй' : 'үлдэгдэлд нэмсэн'}</span>
                    )}
                  </div>
                </div>
                <div className="expense-amount">
                  {income ? '+' : transactions ? '−' : ''}{formatMoney(e.bank?.amount ?? e.amount, currency, { precise: Boolean(e.bank) })}
                </div>
                {((!rowReadOnly && !allocated) || bankAction || recoveryEditable || toSavings || toLoan) && (
                  <ExpenseActionsMenu label={e.note || cat.label} open={openActionsId === e.id}
                    onOpenChange={(open) => setOpenActionsId(open ? e.id : null)}>
                    {bankAction && (
                      <button type="button" onClick={() => setBankRefund({ bank: bankAction, partner, linkedAt: refund?.linkedAt })}>
                        {partner ? <Unlink2 size={16} /> : <Link2 size={16} />}
                        <span>{partner ? 'Буцаалтын холбоосыг салгах…' : 'Буцаалттай холбох…'}</span>
                      </button>
                    )}
                    {recoveryEditable && e.bank && (
                      <button type="button" role="switch" aria-checked={recovered}
                        aria-label="Боломж авах" className="expense-recover-action"
                        disabled={setRecovered.isPending}
                        title="Энэ орлогыг зардал, нөхөн сэргээх өдрүүдийг нөхөн төлөхөд ашигла. Таны банкны үлдэгдэл хэвээр үлдэнэ."
                        onClick={() => { void setRecovered.mutateAsync({ transactionId: e.bank!.id, recovered: !recovered }) }}>
                        <ArrowDownLeft size={16} />
                        <span>Боломж авах</span>
                        <span className={clsx('expense-recover-switch', recovered && 'active')} aria-hidden="true"><i /></span>
                      </button>
                    )}
                    {!rowReadOnly && !income && canRefundExpense(e) && (
                      <button
                        type="button"
                        className={clsx('refund-action', refunded && 'active')}
                        aria-label={`${refunded ? 'Буцаан төлбөр засах' : e.bank ? 'Буцаалтыг гараар бүртгэх' : 'Буцаалт'}: ${e.note || cat.label}`}
                        title={refunded ? 'Буцаан төлбөрийг засварлах эсвэл буцаах' : 'Буцаасан бэлэн мөнгөний бүртгэл'}
                        disabled={setRefunded.isPending}
                        onClick={() => setRefundExpenseId(e.id)}
                      >
                        <RotateCcw size={15} />
                        <span>{refunded ? 'Буцаан төлбөрийг засварлах эсвэл буцаах' : e.bank ? 'Буцаалтыг гараар бүртгэх' : 'Буцаалт'}</span>
                      </button>
                    )}
                    {toSavings && <button type="button" className="savings-action" onClick={() => openAllocation("savings")}>
                      <PiggyBank size={15} /> Хадгаламжид орлого нэмэх
                    </button>}
                    {toLoan && <button type="button" onClick={() => openAllocation("loan")}>
                      <Landmark size={15} /> Зээлийн төлөлтөөр бүртгэх
                    </button>}
                    {!rowReadOnly && !allocated && !income && !savings && !selfTax && !loanPayment && !refunded && !recovered && !e.bet && (
                      <button type="button" aria-label="Засах" title="Засах" onClick={() => setEditing(e)}>
                        <Pencil size={15} /> <span>Засах</span>
                      </button>
                    )}
                    {!rowReadOnly && !allocated && !income && <button
                      type="button"
                      className="danger"
                      aria-label="Устгах"
                      disabled={Boolean(e.billOccurrenceId)}
                      title={e.billOccurrenceId ? "Энэ зардлыг устгахын өмнө Төлбөрийн төлбөрийг буцаах" : "Устгах"}
                      onClick={() => {
                        setDeleteError('')
                        setPendingDelete(e)
                      }}
                    >
                      <Trash2 size={15} />
                      <span>Устгах</span>
                    </button>}
                  </ExpenseActionsMenu>
                )}
                {e.bank?.missingAmount != null && e.bank.missingAmount > 0 && (
                  <small className="expense-missing">
                    Бүртгэлгүй дүн · {formatMoney(e.bank.missingAmount, currency)}
                  </small>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {allocation && <ExpenseAllocationDialog {...allocation} currency={currency} onClose={() => setAllocation(null)} />}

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
            <DialogTitle>Зарлага засах</DialogTitle>
            <DialogDescription>Энэ зардлыг жагсаалтад байрлаа орхихгүйгээр шинэчлээрэй.</DialogDescription>
          </DialogHeader>
          {editing && <ExpenseForm key={editing.id} initial={editing} compact onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>


      {bankRefund && !readOnly && (
        <BankRefundDialog {...bankRefund} currency={currency} onClose={() => setBankRefund(null)} />
      )}
      {pendingRefund && !readOnly && !(pendingRefund.smsKey && refunds?.get(pendingRefund.smsKey)?.partner) && (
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
              <DialogTitle>{isSavingsExpense(pendingDelete) ? 'Санхүүжилтийн сануулгаг устгах уу?' : isSelfTaxExpense(pendingDelete) ? 'Түүхэн шилжүүлэлтийг устгах уу?' : 'Зардлыг устгах уу?'}</DialogTitle>
              <DialogDescription>
                {formatMoney(pendingDelete.amount, listCurrency)}{pendingDelete.note ? ` · ${pendingDelete.note}` : ''}.
                {isSavingsExpense(pendingDelete) && ' Одоогийн циклийн хувьд энэ нь хадгаламжийн шилжүүлэлтийг зогсоодог.'}
                {pendingDelete.smsKey && ' Банкны SMS баримт гүйлгээний жагсаалтад хэвээр үлдэнэ.'}
              </DialogDescription>
            </DialogHeader>
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={del.isPending} onClick={() => setPendingDelete(null)}>Цуцлах</Button>
              <Button type="button" variant="destructive" disabled={del.isPending} onClick={() => {
                setDeleteError('')
                void del.mutateAsync({ id: pendingDelete.id })
                  .then(() => setPendingDelete(null))
                  .catch((error: unknown) => setDeleteError(error instanceof Error ? error.message : 'Зардлыг устгаж чадаагүй.'))
              }}>
                {del.isPending ? 'Санах…' : 'Устгах'}
              </Button>
            </DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  )
}
