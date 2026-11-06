import { HandCoins } from 'lucide-react'
import {
  endOfMonth,
  format,
  startOfMonth,
  subDays,
} from 'date-fns'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { useEstimates } from '@/modules/subscriptions/lib/use-estimates'
import { subscriptionsStore } from '@/modules/subscriptions/lib/store'
import { CategoryChart } from '../components/CategoryChart'
import { PaceBanner } from '../components/PaceBanner'
import { StatCard } from '../components/StatCard'
import { StatGrid } from '../components/StatGrid'
import { TrendChart } from '../components/TrendChart'
import {
  useBudget,
  useExpenses,
  useRevenue,
  useSettings,
} from '../hooks/useFinance'
import { formatMoney, pluralDays } from '../lib/format'
import { survivalWithBillHold } from '../lib/bill-hold'
import {
  biggestExpense,
  categoryBreakdown,
  confidentSpendBuffer,
  spendingPlanDaily,
  dailyAverage,
  dailySeries,
  daysTracked,
  recoveryDays,
  thisMonthTotal,
  thisWeekTotal,
  totalInRange,
  liveWindowExpenses,
  totalOnDate,
  trackingPace,
} from '../lib/stats'
import { DEFAULT_PAYDAY, getCategory } from '../types'

export function AnalyticsPage() {
  const { data: expenses = [] } = useExpenses()
  const { data: settings } = useSettings()
  const { data: budget } = useBudget()
  const { data: revenueConfig } = useRevenue()
  const currency = settings?.currency ?? 'MNT'
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  )
  const { data: subscriptions } = useEstimates(rawSubscriptions)
  const [range, setRange] = useState<7 | 14 | 30 | 90>(30)
  const now = useMemo(() => new Date(), [])
  const survival = survivalWithBillHold(
    revenueConfig ?? { payday: DEFAULT_PAYDAY, entries: [] },
    expenses,
    now,
    subscriptions,
  )
  const dailyLimit = survival.status === 'active'
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0)
  const hasHardLimit = survival.status === "active" || dailyLimit > 0
  const muteWarnings = survival.awaitingBalance
  const needsSetup = !hasHardLimit && survival.status !== 'active'

  const series = useMemo(
    () => dailySeries(expenses, range, now),
    [expenses, range, now],
  )
  const rangeTotal = useMemo(
    () => totalInRange(expenses, subDays(now, range - 1), now),
    [expenses, range, now],
  )
  // Calendar average (includes zero days) — the real pace metric
  const avg = dailyAverage(expenses, { lastDays: range }, now)
  const avgActive = dailyAverage(
    expenses,
    { lastDays: range, onlyDaysWithSpend: true },
    now,
  )
  const monthTotal = thisMonthTotal(expenses, now)
  const weekTotal = thisWeekTotal(expenses, now)
  const breakdown = categoryBreakdown(
    expenses,
    startOfMonth(now),
    endOfMonth(now),
  )
  const biggest = biggestExpense(expenses, now)
  const tracked = daysTracked(expenses)
  const windowExpenses = liveWindowExpenses(expenses, revenueConfig)
  const pace = trackingPace(windowExpenses, dailyLimit, now)
  const todayTotal = totalOnDate(windowExpenses, now)
  const dailyPlan = spendingPlanDaily(survival, dailyLimit)
  const rangeRecover = recoveryDays(rangeTotal, range, dailyPlan)
  const buffer = confidentSpendBuffer(survival, expenses, dailyPlan, now)
  const canSpend = buffer?.amount ?? 0

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Insights</p>
          <h1>Analytics</h1>
        </div>
        <div className="range-tabs">
          {([7, 14, 30, 90] as const).map((d) => (
            <button
              key={d}
              type="button"
              className={range === d ? 'range-tab active' : 'range-tab'}
              onClick={() => setRange(d)}
            >
              {d}d
            </button>
          ))}
        </div>
      </header>

      <PaceBanner
        daysLeft={survival.status === 'active' ? survival.daysLeft : undefined}
        todaySpend={todayTotal}
        dailyLimit={dailyLimit}
        pace={pace}
        buffer={buffer}
        currency={currency}
        muteWarnings={muteWarnings}
        needsSetup={needsSetup}
      />

      <StatGrid collapsible={false}>
        <StatCard
          className="stat-card-featured"
          label="Leftover"
          value={
            muteWarnings || !buffer
              ? '—'
              : formatMoney(canSpend, currency)
          }
          hint={
            muteWarnings
              ? 'Set a new current balance'
              : !buffer
                ? undefined
                : canSpend > 0 && buffer.expected > 0
                  ? `${formatMoney(buffer.spent, currency)} of ${formatMoney(buffer.expected, currency)} planned`
                  : buffer.daysElapsed > 0 && buffer.spent > buffer.expected
                    ? 'Over planned pace'
                    : 'On planned pace'
          }
          icon={<HandCoins size={18} />}
          tone={
            muteWarnings || !buffer
              ? 'default'
              : canSpend > 0
                ? 'good'
                : 'default'
          }
        />
        <StatCard
          label={`Last ${range} days total`}
          value={formatMoney(rangeTotal, currency)}
          hint={
            !hasHardLimit
              ? 'No survive-on budget set'
              : rangeRecover > 0
                ? `${pluralDays(rangeRecover)} at ₮0 to reach the ${formatMoney(dailyPlan, currency)}/day plan`
                : `On pace vs ${formatMoney(dailyPlan, currency)}/day plan`
          }
          tone={!hasHardLimit ? 'default' : avg > dailyPlan ? 'bad' : 'accent'}
        />
        <StatCard
          label="Calendar daily average"
          value={formatMoney(avg, currency)}
          tone={!hasHardLimit ? 'default' : avg > dailyLimit ? 'bad' : 'good'}
        />
        <StatCard
          label="Avg on spend days only"
          value={formatMoney(avgActive, currency)}
          hint="Excludes zeros"
        />
        <StatCard
          label="Survive on per day"
          value={hasHardLimit ? formatMoney(dailyLimit, currency) : 'Not set'}
          hint={`${tracked} unique days logged`}
        />
      </StatGrid>

      <section className="card">
        <div className="card-header">
          <h2>Spending trend</h2>
          <span className="muted">
            Yellow line = {formatMoney(dailyLimit, currency)} survive-on budget
          </span>
        </div>
        <TrendChart
          data={series}
          currency={currency}
          dailyLimit={dailyLimit}
        />
      </section>

      <div className="dashboard-grid">
        <section className="card">
          <div className="card-header">
            <h2>Month categories</h2>
            <span className="muted">
              {format(now, 'MMMM')} · {formatMoney(monthTotal, currency)}
            </span>
          </div>
          <CategoryChart data={breakdown} currency={currency} />
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Highlights</h2>
          </div>
          <ul className="highlights">
            <li>
              <span className="muted">Pace since first expense</span>
              <strong>
                {formatMoney(pace.average, currency)}/day
                <span className="highlight-sub">
                  {pace.days > 0
                    ? `${formatMoney(pace.total, currency)} over ${pace.days} calendar days`
                    : 'No expenses yet'}
                </span>
              </strong>
            </li>
            <li>
              <span className="muted">Biggest expense this month</span>
              {biggest ? (
                <strong>
                  {formatMoney(biggest.amount, currency)}
                  <span className="highlight-sub">
                    {getCategory(biggest.category, settings).emoji}{' '}
                    {biggest.note || getCategory(biggest.category, settings).label} ·{' '}
                    {format(new Date(biggest.date + 'T12:00:00'), 'MMM d')}
                  </span>
                </strong>
              ) : (
                <strong>—</strong>
              )}
            </li>
            <li>
              <span className="muted">This week</span>
              <strong>
                {formatMoney(weekTotal, currency)}
                <span className="highlight-sub">
                  ≈ {formatMoney(weekTotal / 7, currency)}/day
                </span>
              </strong>
            </li>
          </ul>
        </section>
      </div>
    </div>
  )
}
