import { useState } from 'react'
import { History } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import type { BalanceComparison } from '../lib/balance-comparison'
import { formatMoney, pluralDays } from '../lib/format'

export function BalanceComparisonCard({ comparison, currency }: {
  comparison: BalanceComparison
  currency: string
}) {
  const [mode, setMode] = useState<'month' | 'cycle'>('month')
  const point = mode === 'month' ? comparison.sameDateLastMonth : comparison.previousCycleDay
  const date = point.date ? format(parseISO(point.date), 'MMMM do, yyyy') : null
  const current = comparison.currentBalance
  const balance = point.balance
  const gap = point.gap
  const unavailable = point.status === 'no_active_cycle'
    ? 'Start a balance cycle to compare today with your history.'
    : point.status === 'shorter_cycle'
      ? `The previous cycle ended before day ${point.cycleDay}. There is no matching cycle day to compare.`
      : point.status === 'before_reset'
        ? 'This date is before a planning-window reset. Its balance was not retained.'
        : mode === 'cycle'
          ? 'No balance history for the matching day of a previous cycle yet.'
          : `No recorded bank balance for ${date} yet.`

  return (
    <section className="balance-comparison-card" aria-label="Balance lookback">
      <div className="balance-comparison-header">
        <h2><History size={18} aria-hidden="true" /> Balance lookback</h2>
        <div className="balance-comparison-controls" role="group" aria-label="Compare balance by">
          <button type="button" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>Same date last month</button>
          <button type="button" aria-pressed={mode === 'cycle'} onClick={() => setMode('cycle')}>Same day last cycle</button>
        </div>
      </div>
      <div aria-live="polite">
        {comparison.basis === 'bank' && current !== null && comparison.currentObservedOn && (
          <p className="balance-comparison-fact">
            Last reported bank balance <strong>{formatMoney(current, currency, { precise: true })}</strong>
            {' · '}{format(parseISO(comparison.currentObservedOn), 'MMM d, yyyy')}
          </p>
        )}
        {point.monthEndAdjusted && <p className="balance-comparison-note">Last month had no day {parseISO(comparison.today).getDate()}; using its last day.</p>}
        {mode === 'cycle' && point.cycleStart && point.cycleEnd && (
          <p className="balance-comparison-note">Cycle day {point.cycleDay} · {format(parseISO(point.cycleStart), 'MMM d, yyyy')} – {format(parseISO(point.cycleEnd), 'MMM d, yyyy')}</p>
        )}
        {point.status === 'available' && balance !== null && gap !== null && current !== null ? (
          <>
            <p className="balance-comparison-fact">{point.source === 'bank' ? 'Your last reported bank balance' : 'Your estimated spending balance'} on {date} was <strong>{formatMoney(balance, currency, { precise: point.source === 'bank' })}</strong>, which is {gap > 0 ? 'higher than' : gap < 0 ? 'lower than' : 'the same as'} today’s <strong>{formatMoney(current, currency, { precise: comparison.basis === 'bank' })}</strong>.</p>
            {point.observedOn && point.observedOn !== point.date && <p className="balance-comparison-note">Last bank SMS before that date: {format(parseISO(point.observedOn), 'MMM d, yyyy')}.</p>}
            {gap !== 0 && <p className="balance-comparison-difference">{formatMoney(Math.abs(gap), currency, { precise: point.source === 'bank' })} {gap > 0 ? 'less' : 'more'} today.</p>}
            {gap > 0 && point.zeroSpendDays !== null && (
              <p>That gap equals about <strong>{pluralDays(point.zeroSpendDays)} of zero spending</strong> at your current {formatMoney(comparison.dailyPlan, currency)}/day plan.{point.exceedsCycle ? ` That exceeds the ${pluralDays(comparison.fullDaysLeft)} fully remaining in this cycle.` : ''} Zero-spend days preserve cash; they don’t increase your current balance.</p>
            )}
            {gap > 0 && point.zeroSpendDays === null && <p>A zero-spend estimate needs a positive daily plan.</p>}
          </>
        ) : <p>{unavailable}</p>}
      </div>
      <p className="balance-comparison-note">{comparison.basis === 'bank'
        ? 'Bank balances come from SMS. Transactions below your SMS threshold may be missing until the next balance report.'
        : 'Older spending balances are estimates reconstructed from saved cycles and can change with edits. Recorded bank history starts with new SMS; the morning job saves daily records.'}</p>
    </section>
  )
}
