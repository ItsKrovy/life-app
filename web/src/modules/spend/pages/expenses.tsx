import { Archive } from 'lucide-react'
import { useMemo } from 'react'
import { format, parseISO } from 'date-fns'
import { EmailOverview } from '@/modules/finance/email-overview'
import { Collapsible } from '../components/Collapsible'
import { ExpenseList } from '../components/ExpenseList'
import { SelfTaxCard } from '../components/SelfTaxCard'
import { SavingsReminders } from '../components/SavingsReminders'
import { TrackingPausedBanner } from '../components/SpendToggles'
import {
  useAppData,
  useArchives,
  useExpenses,
  useSelfTax,
  useSettings,
} from '../hooks/useFinance'
import { archivePeriodLabel, lifetimeExpenses } from '../lib/archive'
import { formatMoney } from '../lib/format'
import { spendingExpenses, sum } from '../lib/stats'
import { createDefaultAppData, isSavingsExpense } from '../types'

export function ExpensesPage() {
  const { data: appData } = useAppData()
  const { data: expenses = [] } = useExpenses()
  const { data: archives = [] } = useArchives()
  const { data: settings } = useSettings()
  const { data: selfTax } = useSelfTax()
  const currency = settings?.currency ?? 'MNT'
  const live = appData ?? createDefaultAppData()
  const allExpenses = useMemo(() => lifetimeExpenses(live), [live])
  const bankTransactions = live.bankTransactions ?? []
  const bankKeys = new Set(bankTransactions.map(row => row.id))
  const transactionCount = bankTransactions.length + allExpenses.filter(row => !row.smsKey || !bankKeys.has(row.smsKey)).length
  const incomeTotal = sum(bankTransactions.filter(row => row.direction === 'income').map(row => row.amount))
  const outgoingTotal = sum(bankTransactions.filter(row => row.direction === 'expense').map(row => row.amount))
  const spendTotal = sum(spendingExpenses(expenses).map((e) => e.amount))
  const lifetimeSpend = sum(
    spendingExpenses(allExpenses).map((e) => e.amount),
  )
  const savingsTotal = sum(
    expenses.filter(isSavingsExpense).map((e) => e.amount),
  )

  return (
    <div className="page">
      <header className="page-header">
        <div className="flex w-full flex-wrap items-center justify-between gap-4">
          <div>
            <p className="eyebrow">History</p>
            <h1>Transactions</h1>
          </div>
          <EmailOverview />
        </div>
        <div className="header-stats">
          <div className="header-stat"><span className="muted">Money in · bank SMS</span><strong>{formatMoney(incomeTotal, currency, { precise: true })}</strong></div>
          <div className="header-stat"><span className="muted">Money out · bank SMS</span><strong>{formatMoney(outgoingTotal, currency, { precise: true })}</strong></div>
          <div className="header-stat">
            <span className="muted">
              {archives.length > 0 ? 'Net spending · this cycle' : 'Net spending · lifetime'}
            </span>
            <strong>{formatMoney(spendTotal, currency)}</strong>
          </div>
          {archives.length > 0 && (
            <div className="header-stat">
              <span className="muted">Net spending · lifetime</span>
              <strong>{formatMoney(lifetimeSpend, currency)}</strong>
            </div>
          )}
          {savingsTotal > 0 && (
            <div className="header-stat">
              <span className="muted">To savings</span>
              <strong>{formatMoney(savingsTotal, currency)}</strong>
            </div>
          )}
        </div>
      </header>

      <TrackingPausedBanner />

      <SavingsReminders />

      <SelfTaxCard
        accrued={selfTax.accrued}
        rate={selfTax.rate}
        currency={currency}
      />

      <section className="card">
        <div className="card-header">
          <h2>Transactions</h2>
          <span className="muted">{transactionCount} items</span>
        </div>
        <p className="muted settings-desc">Bank SMS records income and outgoing payments, including transfers. Bank receipts stay in history across cycles and while spending tracking is paused. Amounts below your SMS threshold may be missing.</p>
        <ExpenseList expenses={allExpenses} transactions={bankTransactions} editableIds={new Set(expenses.map(row => row.id))} currency={currency} showFilters />
      </section>

      {archives.length > 0 && (
        <section className="card archive-card">
          <div className="card-header">
            <h2>
              <Archive size={16} /> Past cycles
            </h2>
            <span className="muted">
              {archives.length} archived
            </span>
          </div>
          <p className="muted settings-desc">
            Closed when a new current balance was set. Read-only — they do
            not count toward today&apos;s daily spend or leftover.
          </p>
          <div className="archive-list">
            {archives.map((archive) => {
              const spend = sum(
                spendingExpenses(archive.expenses).map((e) => e.amount),
              )
              return (
                <Collapsible
                  key={archive.id}
                  storageKey={`spend-archive-${archive.id}`}
                  className="archive-cycle"
                  defaultOpen={false}
                  header={
                    <div className="archive-cycle-head">
                      <strong>{archivePeriodLabel(archive)}</strong>
                      <span className="muted">
                        {archive.expenses.length} item
                        {archive.expenses.length === 1 ? '' : 's'} ·{' '}
                        {formatMoney(spend, currency)}
                        {' · archived '}
                        {format(
                          parseISO(archive.archivedAt),
                          'MMM d, yyyy',
                        )}
                      </span>
                    </div>
                  }
                >
                  <ExpenseList
                    expenses={archive.expenses}
                    currency={currency}
                    readOnly
                  />
                </Collapsible>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
