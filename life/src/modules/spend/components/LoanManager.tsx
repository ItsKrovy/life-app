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
  const pending = activeLoans(loans)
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
      setError('Enter a pending loan amount')
      return
    }
    if (!dueDate) {
      setError('Pick a due date')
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
      setError('Could not save loan')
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
                    {formatMoney(loan.amount, currency)} · due{' '}
                    {loanDueLabel(loan.dueDate)}
                    {advice.urgency === 'overdue'
                      ? ` · ${pluralDays(Math.abs(advice.daysUntil))} overdue`
                      : advice.urgency === 'today'
                        ? ' · today'
                        : ` · ${pluralDays(advice.daysUntil)} left`}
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
                          `Mark ${formatMoney(loan.amount, currency)} paid?`,
                        )
                      ) {
                        void markPaid.mutateAsync(loan.id).then(() => {
                          onMessage?.('Loan marked paid')
                        })
                      }
                    }}
                  >
                    Mark paid
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={`Delete ${loanLabel(loan)}`}
                    disabled={deleteLoan.isPending}
                    onClick={() => {
                      if (confirm('Delete this loan reminder?')) {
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
          {addLoan.isPending ? 'Saving…' : 'Add loan reminder'}
        </button>
      </form>
    </div>
  )
}
