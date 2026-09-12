import { Archive } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { Collapsible } from '../components/Collapsible'
import { ExpenseForm } from '../components/ExpenseForm'
import { ExpenseList } from '../components/ExpenseList'
import { SelfTaxCard } from '../components/SelfTaxCard'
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
  const spendTotal = sum(spendingExpenses(expenses).map((e) => e.amount))
  const lifetimeSpend = sum(
    spendingExpenses(lifetimeExpenses(live)).map((e) => e.amount),
  )
  const savingsTotal = sum(
    expenses.filter(isSavingsExpense).map((e) => e.amount),
  )

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">History</p>
          <h1>All expenses</h1>
        </div>
        <div className="header-stats">
          <div className="header-stat">
            <span className="muted">
              {archives.length > 0 ? 'This cycle' : 'Lifetime spending'}
            </span>
            <strong>{formatMoney(spendTotal, currency)}</strong>
          </div>
          {archives.length > 0 && (
            <div className="header-stat">
              <span className="muted">Lifetime spending</span>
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

      <SelfTaxCard
        accrued={selfTax.accrued}
        rate={selfTax.rate}
        currency={currency}
      />

      <div className="dashboard-grid">
        <section className="card">
          <ExpenseForm />
        </section>
        <section className="card">
          <div className="card-header">
            <h2>Transactions</h2>
            <span className="muted">{expenses.length} items</span>
          </div>
          <ExpenseList
            expenses={expenses}
            currency={currency}
            showFilters
          />
        </section>
      </div>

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
