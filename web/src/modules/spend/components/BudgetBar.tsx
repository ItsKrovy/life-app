import clsx from 'clsx'
import { formatMoney } from '../lib/format'

interface BudgetBarProps {
  spent: number
  limit: number
  currency?: string
  label?: string
  remainingLabel?: string
  overLabel?: string
  footerLeft?: string
  footerRight?: string
}

export function BudgetBar({
  spent,
  limit,
  currency = 'MNT',
  label = 'Өдрийн хязгаар',
  remainingLabel,
  overLabel,
  footerLeft,
  footerRight,
}: BudgetBarProps) {
  const pct = limit > 0 ? Math.min((spent / limit) * 100, 100) : 0
  const over = limit > 0 && spent > limit
  const remaining = limit - spent
  const tone = !limit ? 'good' : over ? 'bad' : pct >= 85 ? 'warn' : 'good'
  const rawPct = limit > 0 ? (spent / limit) * 100 : 0

  return (
    <div className="budget-bar-card">
      <div className="budget-bar-header">
        <div>
          <h3>{label}</h3>
          <p>
            {formatMoney(spent, currency)} нь {formatMoney(limit, currency)}
          </p>
        </div>
        <div className={clsx('budget-remaining', `tone-${tone}`)}>
          {over
            ? overLabel ?? `${formatMoney(Math.abs(remaining), currency)} давсан`
            : remainingLabel ?? `${formatMoney(remaining, currency)} үлдсэн`}
        </div>
      </div>
      <div className="progress-track">
        <div
          className={clsx('progress-fill', `tone-${tone}`)}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="budget-meta">
        <span>{footerLeft ?? `${rawPct.toFixed(0)}Өдрийн хязгаарын %`}</span>
        {footerRight && <span>{footerRight}</span>}
      </div>
    </div>
  )
}
