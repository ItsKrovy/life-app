import clsx from 'clsx'
import { format } from 'date-fns'
import { Landmark, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  useAddLoan,
  useDeleteLoan,
  useMarkLoanPaid,
} from '../hooks/useFinance'
import { formatMoney, pluralDays } from '../lib/format'
import {
  activeLoans,
  adviseLoan,
  loanDueLabel,
  loanLabel,
  sortByDueDate,
} from '../lib/loans'
import type { Loan } from '../types'
import { LoanFields } from './LoanFields'

interface LoanManagerProps {
  loans: Loan[]
  currency?: string
  dailyPace?: number
  leftover?: number
  onMessage?: (message: string) => void
}

export function LoanManager({
  loans,
  currency = 'MNT',
  dailyPace,
  leftover,
  onMessage,
}: LoanManagerProps) {
  const addLoan = useAddLoan()
  const markPaid = useMarkLoanPaid()
  const deleteLoan = useDeleteLoan()
  const pending = sortByDueDate(activeLoans(loans))
  const now = new Date()

  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState(format(now, 'yyyy-MM-dd'))
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Зээлийн үлдэгдлийг оруулна уу')
      return
    }
    if (!dueDate) {
      setError('Тэмцэх өдрийг сонгоно уу')
      return
    }
    try {
      await addLoan.mutateAsync({
        amount: num,
        dueDate,
        note: note.trim() || undefined,
      })
      setAmount('')
      setNote('')
      onMessage?.('Loan saved')
    } catch {
      setError('Зээлийг хадгалж чадаагүй')
    }
  }

  return (
    <div className="loan-manager">
      {pending.length > 0 && (
        <ul className="loan-list">
          {pending.map((loan) => {
            const advice = adviseLoan(loan, now, { dailyPace, leftover })
            return (
              <li
                key={loan.id}
                className={clsx('loan-item', `tone-${advice.tone}`)}
              >
                <div className="loan-item-main">
                  <strong>{loanLabel(loan)}</strong>
                  <span className="muted">
                    {formatMoney(loan.amount, currency)} · учиртай{' '}
                    {loanDueLabel(loan.dueDate)}
                    {advice.urgency === 'overdue'
                      ? ` · ${pluralDays(Math.abs(advice.daysUntil))} хоцрогдсон`
                      : advice.urgency === 'today'
                        ? ' · өнөөдөр'
                        : ` · ${pluralDays(advice.daysUntil)} зүүн`}
                  </span>
                </div>
                <div className="loan-item-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={markPaid.isPending}
                    onClick={() => {
                      if (
                        confirm(
                          `Марк ${formatMoney(loan.amount, currency)} төлсөн үү?`,
                        )
                      ) {
                        void markPaid.mutateAsync(loan.id).then(() => {
                          onMessage?.('Loan marked paid')
                        })
                      }
                    }}
                  >
                    Төлсөн гэж тэмдэглэх
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={`Устгах ${loanLabel(loan)}`}
                    disabled={deleteLoan.isPending}
                    onClick={() => {
                      if (confirm('Энэ зээлийн сануулгаг устгах уу?')) {
                        void deleteLoan.mutateAsync(loan.id)
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <form className="settings-form" onSubmit={(e) => void handleSubmit(e)}>
        <LoanFields
          idPrefix="settings-loan"
          currency={currency}
          amount={amount}
          dueDate={dueDate}
          note={note}
          onAmount={setAmount}
          onDueDate={setDueDate}
          onNote={setNote}
        />
        {error && <p className="form-error">{error}</p>}
        <button
          type="submit"
          className="btn primary"
          disabled={addLoan.isPending}
        >
          <Landmark size={16} />
          {addLoan.isPending ? 'Хадгалж байна…' : 'Зээлийн сануулга нэмэх'}
        </button>
      </form>
    </div>
  )
}
