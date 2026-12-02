import { FlagBetDialog } from './FlagBetDialog'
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

const betStatuses = { pending: 'Хүлээгдэж байна', won: 'Хожсон', lost: 'Хожигдсон' } as const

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
          (e.bank?.direction === 'income' ? `income${e.betIncome ? ' боодол боодол' : ''}`
            : e.bankOnly && !e.bankCategorized ? 'банкны төлбөр' : getCategory(e.category, appData?.settings).label.toLowerCase()).includes(q),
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
          Зардлыг нөхөж, нөхөн сэргээх хугацааг богино болгохын тулд орж ирэх мөнгөний нөхөн сэргээх функцийг асаана уу. Буцаах нь буцаасан бэлэн мөнгийг гар аргаар нэмнэ.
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
            const category = getCategory(e.category, appData?.settings)
            const cat = income ? { label: 'Орлого', emoji: '↙', color: '#22c55e' }
              : e.bankOnly && !e.bankCategorized ? { ...category, label: 'Банкны төлбөр' } : category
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
                    {e.betIncome && <span className="self-tax-badge">Тоглолтын орлого</span>}
                    {e.bet && <span className="self-tax-badge">Бооцоо · {betStatuses[e.bet.status]} · {e.bet.odds}</span>}
                    {income && <span className="savings-badge">Орлого</span>}
                    {refunded && <span className="refund-badge">Буцаасан</span>}
                    {recovered && <span className="recovery-badge">Боломж авах · Зардлыг нөхөх</span>}
                    {reserved && <span className="savings-badge">Шаардлагатай төлбөр · зарцуулалтгүй</span>}
                    {e.billOccurrenceId && !reserved && <span className="self-tax-badge">Төлбөр төлөлт</span>}
                    {savings && (
                      <span className="savings-badge">Хэрэглээгүй</span>
                    )}
                    {selfTax && (
                      <span className="savings-badge">Хэрэглээгүй</span>
                    )}
                    {loanPayment && <span className="savings-badge">Зээлийн төлбөр · зарцуулалт биш</span>}
                  </div>
                  <div className="expense-sub">
                    {e.bet
                      ? e.bet.status === 'lost' ? 'Бооцоо · Алдсан дүн зарлагад тооцогдсон' : 'Бооцоо · Банкнаас гарсан гүйлгээ'
                      : recovered
                      ? 'Орлого · зардал, нөхөн сэргээх өдрүүдийг бууруулдаг'
                      : refunded
                      ? `${cat.label} · зарцуулалтын нийт дүнгээс хасагдсан`
                      : loanPayment
                      ? 'Зээлийн нөхөн төлбөр · зардал нийлбэрээс хасагдсан'
                      : reserved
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
                    {refunded && e.refundAmount != null && (
                      <span className="expense-refund-receipt">хүлээн авсан {formatMoney(e.refundAmount, currency)} · тэнцвэрт нэмсэн</span>
                    )}
                  </div>
                </div>
                <div className="expense-amount">
                  {income ? '+' : transactions ? '−' : ''}{formatMoney(e.bank?.amount ?? e.amount, currency, { precise: Boolean(e.bank) })}
                </div>
                {(!rowReadOnly || recoveryEditable || incomeBetEditable) && (
                  <ExpenseActionsMenu label={e.note || cat.label} open={openActionsId === e.id}
                    onOpenChange={(open) => setOpenActionsId(open ? e.id : null)}>
                    {!rowReadOnly && canFlagBet(e) && <button type="button" onClick={() => setBetExpenseId(e.id)}>{e.bet ? 'Бооцооны коэффициент засах' : 'Бооцоо гэж тэмдэглэх'}</button>}
                    {incomeBetEditable && e.bank && <button type="button" role="switch" aria-checked={Boolean(e.betIncome)}
                      disabled={setIncomeBetFlag.isPending}
                      title="Энэ орлогыг зөвхөн тодорхойлолт болгон тэмдэглэ. Нийт дүн эсвэл бооцооны үр дүнг өөрчлөхгүй."
                      onClick={() => {
                        setIncomeBetError('')
                        void setIncomeBetFlag.mutateAsync({ transactionId: e.bank!.id, flagged: !e.betIncome })
                          .catch((err) => setIncomeBetError(err instanceof Error ? err.message : 'Орлогын тэмдэгтийг хадгалах боломжгүй.'))
                      }}>{e.betIncome ? 'Тоглолтын орлогын далбааг хасах' : 'Тоглолтын орлого болгон туг'}</button>}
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
                    {!income && canRefundExpense(e) && (
                      <button
                        type="button"
                        className={clsx('refund-action', refunded && 'active')}
                        aria-label={`${refunded ? 'Саналах буцалт' : 'Буцаалт'}: ${e.note || cat.label}`}
                        title={refunded ? 'Буцаан төлбөрийг засварлах эсвэл буцаах' : 'Буцаасан бэлэн мөнгөний бүртгэл'}
                        disabled={setRefunded.isPending}
                        onClick={() => setRefundExpenseId(e.id)}
                      >
                        <RotateCcw size={15} />
                        <span>{refunded ? 'Буцаан төлбөрийг засварлах эсвэл буцаах' : 'Буцаалт'}</span>
                      </button>
                    )}
                    {!income && !savings && !selfTax && !loanPayment && !refunded && !recovered && !e.bet && (
                      <>
                        <button
                          type="button"
                          className="savings-action"
                          aria-label="Санхүүжилт гэж тэмдэглэ"
                          title="Санхүүжилт гэж тэмдэглэ"
                          disabled={markAsSavings.isPending || Boolean(e.billOccurrenceId)}
                          onClick={() => {
                            if (
                              confirm(
                                `Марк ${formatMoney(e.amount, listCurrency)} хэмнэлтийн хувьд? Энэ нь цаашид зардал гэж тооцогдохгүй болно.`,
                              )
                            ) {
                              void markAsSavings.mutateAsync(e.id)
                            }
                          }}
                        >
                          <PiggyBank size={15} />
                          <span>Санхүүжилт гэж тэмдэглэ</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Засах"
                          title="Засах"
                          onClick={() => setEditing(e)}
                        >
                          <Pencil size={15} />
                          <span>Засах</span>
                        </button>
                      </>
                    )}
                    {!income && <button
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
            <DialogTitle>Зарлага засах</DialogTitle>
            <DialogDescription>Энэ зардлыг жагсаалтад байрлаа орхихгүйгээр шинэчлээрэй.</DialogDescription>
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
              <DialogTitle>{isSavingsExpense(pendingDelete) ? 'Санхүүжилтийн сануулгаг устгах уу?' : isSelfTaxExpense(pendingDelete) ? 'Түүхэн шилжүүлэлтийг устгах уу?' : 'Зардлыг устгах уу?'}</DialogTitle>
              <DialogDescription>
                {formatMoney(pendingDelete.amount, listCurrency)}{pendingDelete.note ? ` · ${pendingDelete.note}` : ''}.
                {isSavingsExpense(pendingDelete) && ' Одоогийн циклийн хувьд энэ нь хадгаламжийн шилжүүлэлтийг зогсоодог.'}
                {pendingDelete.smsKey && ' Анхны SMS нь Банкийн хүлээн авалтын дор үлдэх болно.'}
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
