import { HandCoins } from 'lucide-react'
import {
  endOfMonth,
  format,
  parseISO,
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
import { useAppData } from '../hooks/useFinance'
import { formatMoney, pluralDays } from '../lib/format'
import { survivalWithBillHold } from '../lib/bill-hold'
import { currentDailyLimit } from '../lib/revenue'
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
import { getCategory } from '../types'

export function AnalyticsPage() {
  const { data } = useAppData()
  const { expenses, settings, budget, revenue, bankTransactions } = data
  const currency = settings?.currency ?? 'MNT'
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  )
  const { data: subscriptions } = useEstimates(rawSubscriptions)
  const [range, setRange] = useState<7 | 14 | 30 | 90>(30)
  const today = format(new Date(), 'yyyy-MM-dd')
  const now = useMemo(() => parseISO(today), [today])
  const survival = survivalWithBillHold(data, now, subscriptions)
  const dailyLimit = currentDailyLimit(survival, budget?.dailyLimit, currency)
  const hasHardLimit = survival.status === "active" || dailyLimit > 0
  const muteWarnings = survival.awaitingBalance
  const needsSetup = !hasHardLimit && !muteWarnings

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
  const windowExpenses = liveWindowExpenses(expenses, revenue, survival.budgetReset, bankTransactions)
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
          <p className="eyebrow">Мэдээлэл</p>
          <h1>Дүн шинжилгээ</h1>
        </div>
        <div className="range-tabs">
          {([7, 14, 30, 90] as const).map((d) => (
            <button
              key={d}
              type="button"
              className={range === d ? 'range-tab active' : 'range-tab'}
              onClick={() => setRange(d)}
            >
              {d} хоног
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
          label="Илүүдэл"
          value={
            muteWarnings || !buffer
              ? '—'
              : formatMoney(canSpend, currency)
          }
          hint={
            muteWarnings
              ? 'Одоогийн үлдэгдлээ шинэчилнэ үү'
              : !buffer
                ? undefined
                : canSpend > 0 && buffer.expected > 0
                  ? `${formatMoney(buffer.spent, currency)} нь ${formatMoney(buffer.expected, currency)} төлөвлөсөн`
                  : buffer.daysElapsed > 0 && buffer.spent > buffer.expected
                    ? 'Зорилгоос хэтэрсэн хурд'
                    : 'Зорилгосон хурдтайгаар'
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
          label={`Сүүлчийн ${range} нийт өдрүүд`}
          value={formatMoney(rangeTotal, currency)}
          hint={
            !hasHardLimit
              ? 'Амьдрах төсвийн багц байхгүй'
              : rangeRecover > 0
                ? `Өдрийн ${formatMoney(dailyLimit, currency)}-ийн төсөвт багтахын тулд ${pluralDays(rangeRecover)} зарлага гаргахгүй байх хэрэгтэй`
                : `Өдрийн төсөв ${formatMoney(dailyLimit, currency)}`
          }
          tone={!hasHardLimit ? 'default' : avg > dailyPlan ? 'bad' : 'accent'}
        />
        <StatCard
          label="Цагаан сарын өдөр тутмын дундаж"
          value={formatMoney(avg, currency)}
          tone={!hasHardLimit ? 'default' : avg > dailyLimit ? 'bad' : 'good'}
        />
        <StatCard
          label="Зөвхөн зарцуулах өдрүүдийн дундаж"
          value={formatMoney(avgActive, currency)}
          hint="Нууруудыг эс тооцдог"
        />
        <StatCard
          label="Өдрийн хязгаар"
          value={hasHardLimit ? formatMoney(dailyLimit, currency) : 'Not set'}
          hint={`${tracked} өвөрмөц өдрүүд бүртгэгдсэн`}
        />
      </StatGrid>

      <section className="card">
        <div className="card-header">
          <h2>Зардлын чиг хандлага</h2>
          <span className="muted">
            Шар шугам = {formatMoney(dailyLimit, currency)} өдрийн төсөв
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
            <h2>Сарын ангилал</h2>
            <span className="muted">
              {format(now, "M-'р' 'сар'")} · {formatMoney(monthTotal, currency)}
            </span>
          </div>
          <CategoryChart data={breakdown} currency={currency} />
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Тод баримтууд</h2>
          </div>
          <ul className="highlights">
            <li>
              <span className="muted">Эхний зардал гарснаас хойшхи хурд</span>
              <strong>
                {formatMoney(pace.average, currency)}/day
                <span className="highlight-sub">
                  {pace.days > 0
                    ? `${formatMoney(pace.total, currency)} давсан ${pace.days} календарь өдрүүд`
                    : 'Зарлага бүртгээгүй байна'}
                </span>
              </strong>
            </li>
            <li>
              <span className="muted">Энэ сарын хамгийн том зардал</span>
              {biggest ? (
                <strong>
                  {formatMoney(biggest.amount, currency)}
                  <span className="highlight-sub">
                    {getCategory(biggest.category, settings).emoji}{' '}
                    {biggest.note || getCategory(biggest.category, settings).label} ·{' '}
                    {format(new Date(biggest.date + 'T12:00:00'), "M-'р' 'сарын' d")}
                  </span>
                </strong>
              ) : (
                <strong>—</strong>
              )}
            </li>
            <li>
              <span className="muted">Энэ долоо хоног</span>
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
