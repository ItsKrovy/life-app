import clsx from 'clsx'
import { Landmark } from 'lucide-react'
import { useMarkLoanPaid } from '../hooks/useFinance'
import { formatMoney } from '../lib/format'
import {
  adviseLoan,
  loanDueLabel,
  loanLabel,
  loanTip,
  loanTitle,
  sortByDueDate,
  type LoanAdvice,
} from '../lib/loans'
import type { Loan } from '../types'

interface LoanCardProps {
  loans: Loan[]
  currency?: string
  dailyPace?: number
  leftover?: number
  now?: Date
}

export function LoanCard({
  loans,
  currency = 'MNT',
  dailyPace,
  leftover,
  now = new Date(),
}: LoanCardProps) {
  const markPaid = useMarkLoanPaid()
  const pending = sortByDueDate(loans)
  if (pending.length === 0) return null

  const primary = adviseLoan(pending[0]!, now, { dailyPace, leftover })
  const extras = pending.slice(1)

  return (
    <section className={clsx('card loan-card', `tone-${primary.tone}`)}>
      <div className="loan-card-head">
        <div className="pace-banner-icon">
          <Landmark size={22} />
        </div>
        <div>
          <p className="eyebrow">Зээл</p>
          <h2>{loanTitle(primary)}</h2>
          <p className="muted">{loanTip(primary, currency)}</p>
        </div>
      </div>

      {extras.length > 0 && (
        <ul className="loan-card-extras">
          {extras.map((loan) => {
            const extra = adviseLoan(loan, now, { dailyPace, leftover })
            return (
              <li key={loan.id}>
                <strong>{loanLabel(loan)}</strong>
                <span>
                  {formatMoney(loan.amount, currency)} · {duePhrase(extra)}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <div className="loan-card-actions">
        <button
          type="button"
          className="btn secondary"
          disabled={markPaid.isPending}
          onClick={() => {
            if (
              confirm(
                `Марк ${formatMoney(primary.loan.amount, currency)} төлсөн үү?`,
              )
            ) {
              void markPaid.mutateAsync(primary.loan.id)
            }
          }}
        >
          {markPaid.isPending ? 'Хадгалж байна…' : 'Төлсөн гэж тэмдэглэх'}
        </button>
      </div>
    </section>
  )
}

function duePhrase(advice: LoanAdvice): string {
  if (advice.urgency === 'overdue') return `${loanDueLabel(advice.loan.dueDate)} · overdue`
  if (advice.urgency === 'today') return 'өнөөдөр төлөх хугацаа'
  return `due ${loanDueLabel(advice.loan.dueDate)}`
}
