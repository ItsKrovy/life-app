import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Banknote,
  CalendarOff,
  CalendarRange,
  Coins,
  Landmark,
  PiggyBank,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react'
import { format, parseISO } from 'date-fns'
import clsx from 'clsx'
import type { ReactNode } from 'react'
import { AchievementsPanel } from '../components/AchievementsPanel'
import { StatCard } from '../components/StatCard'
import { StatGrid } from '../components/StatGrid'
import { useSettings } from '../hooks/useFinance'
import { useLifetimeCache } from '../hooks/useLifetimeCache'
import { formatMoney, pluralDays } from '../lib/format'
import { getCategory, type AppSettings } from '../types'

function formatDay(iso: string): string {
  return format(parseISO(iso.length === 10 ? `${iso}T12:00:00` : iso), 'MMM d, yyyy')
}

function ofPercent(value: number): string {
  return `${(value * 100).toFixed(0)}%`
}

function expenseLine(expense: {
  date: string
  note: string
  category: Parameters<typeof getCategory>[0]
}, settings?: AppSettings): string {
  const cat = getCategory(expense.category, settings)
  const note = expense.note || cat.label
  return `${cat.emoji} ${note} · ${formatDay(expense.date)}`
}

function HighlightCard({
  icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: ReactNode
  label: string
  value: string
  sub?: string
  tone?: 'good' | 'warn' | 'accent'
}) {
  return (
    <article className="highlight-card">
      <div className={clsx('highlight-icon', tone && `tone-${tone}`)}>{icon}</div>
      <strong className="highlight-value">{value}</strong>
      <h3>{label}</h3>
      {sub && <p>{sub}</p>}
    </article>
  )
}

export function SummaryPage() {
  const { data: settings } = useSettings()
  const { status, cache, error } = useLifetimeCache()
  const currency = settings?.currency ?? 'MNT'
  const summary = cache?.summary
  const empty =
    summary != null &&
    summary.spendCount === 0 &&
    summary.totalSalary === 0 &&
    summary.cyclesCompleted === 0

  const header = (
    <header className="page-header">
      <div>
        <p className="eyebrow">Lifetime</p>
        <h1>Overall summary</h1>
      </div>
      {summary ? (
        <div className="header-stats">
          <div className="header-stat">
            <span className="muted">Cycles closed</span>
            <strong>{summary.cyclesCompleted}</strong>
          </div>
          {summary.firstDate && (
            <div className="header-stat">
              <span className="muted">Tracking since</span>
              <strong>{formatDay(summary.firstDate)}</strong>
            </div>
          )}
          {cache?.calendarDate && (
            <div className="header-stat">
              <span className="muted">As of</span>
              <strong>{formatDay(cache.calendarDate)}</strong>
            </div>
          )}
        </div>
      ) : null}
    </header>
  )

  if (!summary) {
    return (
      <div className="page">
        {header}
        <section className="card">
          <p className="muted">
            {status === 'loading'
              ? 'Loading daily summary…'
              : status === 'error'
                ? error || 'Could not load the daily summary.'
                : 'Summary updates daily at 8:00 AM (Mongolia). Nothing cached yet.'}
          </p>
        </section>
      </div>
    )
  }

  if (empty) {
    return (
      <div className="page">
        {header}
        <section className="card">
          <p className="muted">
            Nothing to summarize yet. Log a current balance and some spends —
            closed cycles stay in here forever.
          </p>
        </section>
      </div>
    )
  }

  return (
    <div className="page">
      {header}

      <StatGrid collapsible={false}>
        <StatCard
          className="stat-card-featured"
          label="Total spent"
          value={formatMoney(summary.totalSpend, currency)}
          hint={`${summary.spendCount} spends · ${formatMoney(summary.averageDaily, currency)}/day`}
          icon={<Coins size={18} />}
          tone="accent"
        />
        <StatCard
          label="Payday totals"
          value={formatMoney(summary.totalSalary, currency)}
          hint={
            summary.salaryCount > 0
              ? `${summary.salaryCount} starting balances · avg ${formatMoney(summary.averageSalary, currency)}`
              : 'No starting balances logged'
          }
          icon={<Banknote size={18} />}
        />
        <StatCard
          label="Sent to savings"
          value={formatMoney(summary.totalSaved, currency)}
          hint={
            summary.savingsRate != null
              ? `${ofPercent(summary.savingsRate)} of payday totals`
              : `${summary.savingsCount} transfers`
          }
          icon={<PiggyBank size={18} />}
          tone={summary.totalSaved > 0 ? 'good' : 'default'}
        />
        <StatCard
          label="Self-tax paid"
          value={formatMoney(summary.totalSelfTax, currency)}
          hint={`${summary.selfTaxCount} payments`}
          icon={<Zap size={18} />}
        />
        <StatCard
          label="Zero-spend days"
          value={String(summary.zeroDays)}
          hint={
            summary.daysSpanned > 0
              ? `${summary.zeroDayPercent.toFixed(0)}% of ${pluralDays(summary.daysSpanned)} · longest streak ${pluralDays(summary.longestZeroStreak)}`
              : 'No calendar span yet'
          }
          icon={<CalendarOff size={18} />}
          tone={summary.zeroDays > 0 ? 'good' : 'default'}
        />
        <StatCard
          label="Highest spend"
          value={
            summary.highestSpend
              ? formatMoney(summary.highestSpend.amount, currency)
              : '—'
          }
          hint={
            summary.highestSpend
              ? expenseLine(summary.highestSpend, settings)
              : undefined
          }
          icon={<Landmark size={18} />}
        />
      </StatGrid>

      <section className="card">
        <div className="card-header">
          <h2>Highlights</h2>
        </div>
        <div className="highlights-grid">
          {summary.highestSpend && (
            <HighlightCard
              icon={<TrendingUp size={16} />}
              tone="warn"
              label="Highest spend"
              value={formatMoney(summary.highestSpend.amount, currency)}
              sub={expenseLine(summary.highestSpend, settings)}
            />
          )}
          {summary.lowestSpend && (
            <HighlightCard
              icon={<TrendingDown size={16} />}
              tone="good"
              label="Lowest spend"
              value={formatMoney(summary.lowestSpend.amount, currency)}
              sub={expenseLine(summary.lowestSpend, settings)}
            />
          )}
          {summary.highestDay && (
            <HighlightCard
              icon={<CalendarRange size={16} />}
              tone="warn"
              label="Busiest day"
              value={formatMoney(summary.highestDay.total, currency)}
              sub={formatDay(summary.highestDay.date)}
            />
          )}
          {summary.lowestSpendDay && (
            <HighlightCard
              icon={<CalendarOff size={16} />}
              tone="good"
              label="Quietest day"
              value={formatMoney(summary.lowestSpendDay.total, currency)}
              sub={formatDay(summary.lowestSpendDay.date)}
            />
          )}
          {summary.biggestSavings && (
            <HighlightCard
              icon={<PiggyBank size={16} />}
              tone="good"
              label="Biggest savings transfer"
              value={formatMoney(summary.biggestSavings.amount, currency)}
              sub={`${formatDay(summary.biggestSavings.date)}${
                summary.biggestSavings.note
                  ? ` · ${summary.biggestSavings.note}`
                  : ''
              }`}
            />
          )}
          {summary.biggestSelfTax && (
            <HighlightCard
              icon={<Zap size={16} />}
              tone="warn"
              label="Biggest self-tax"
              value={formatMoney(summary.biggestSelfTax.amount, currency)}
              sub={formatDay(summary.biggestSelfTax.date)}
            />
          )}
          {summary.biggestSalary && (
            <HighlightCard
              icon={<Banknote size={16} />}
              tone="accent"
              label="Biggest payday pot"
              value={formatMoney(summary.biggestSalary.amount, currency)}
              sub={formatDay(summary.biggestSalary.receivedOn)}
            />
          )}
          <HighlightCard
            icon={<ArrowRightLeft size={16} />}
            label="Spend vs payday"
            value={summary.spendRate != null ? ofPercent(summary.spendRate) : '—'}
            sub={`${summary.daysWithSpend} days with spend${
              summary.currentZeroStreak > 0
                ? ` · zero streak ${pluralDays(summary.currentZeroStreak)}`
                : ''
            }`}
          />
          {summary.topCategory && (
            <HighlightCard
              icon={<Coins size={16} />}
              tone="accent"
              label="Top category"
              value={getCategory(summary.topCategory.category, settings).label}
              sub={`${formatMoney(summary.topCategory.total, currency)} lifetime`}
            />
          )}
          {summary.bestCycle && (
            <HighlightCard
              icon={<ArrowDown size={16} />}
              tone="good"
              label="Leanest closed cycle"
              value={`${formatMoney(summary.bestCycle.spend, currency)} spent`}
              sub={summary.bestCycle.label}
            />
          )}
          {summary.worstCycle &&
            summary.worstCycle.id !== summary.bestCycle?.id && (
              <HighlightCard
                icon={<ArrowUp size={16} />}
                tone="warn"
                label="Heaviest closed cycle"
                value={`${formatMoney(summary.worstCycle.spend, currency)} spent`}
                sub={summary.worstCycle.label}
              />
            )}
        </div>
      </section>

      <AchievementsPanel achievements={summary.achievements} />

      {summary.cycles.length > 0 && (
        <section className="card">
          <div className="card-header">
            <h2>Cycles</h2>
            <span className="muted">{summary.cycles.length}</span>
          </div>
          <ul className="cycle-summary-list">
            {summary.cycles.map((cycle) => (
              <li key={cycle.id}>
                <div>
                  <strong>
                    {cycle.label}
                    {cycle.live ? ' · live' : ''}
                  </strong>
                  <span className="highlight-sub">
                    {cycle.expenseCount} spends
                    {cycle.zeroDays > 0 ? ` · ${cycle.zeroDays} zero days` : ''}
                    {cycle.underBudget && !cycle.live ? ' · under the pot' : ''}
                  </span>
                </div>
                <div className="cycle-summary-nums">
                  <span>{formatMoney(cycle.spend, currency)} spent</span>
                  {cycle.saved > 0 && (
                    <span>{formatMoney(cycle.saved, currency)} saved</span>
                  )}
                  {cycle.salary > 0 && (
                    <span>{formatMoney(cycle.salary, currency)} in</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
