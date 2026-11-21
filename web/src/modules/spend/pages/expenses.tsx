import { Archive } from 'lucide-react'
import { useMemo } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { format, parseISO } from 'date-fns'
import { FinanceOverviewLink } from '@/modules/ai/finance-overview-link'
import { Collapsible } from '../components/Collapsible'
import { ExpenseList } from '../components/ExpenseList'
import { SavingsReminders } from '../components/SavingsReminders'
import { TrackingPausedBanner } from '../components/SpendToggles'
import {
  useAppData,
  useArchives,
  useExpenses,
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
  const currency = settings?.currency ?? 'MNT'
  const live = appData ?? createDefaultAppData()
  const allExpenses = useMemo(() => lifetimeExpenses(live), [live])
  const bankTransactions = live.bankTransactions ?? []
  const expenseKeys = new Set(allExpenses.map(row => row.smsKey))
  const linkedTransactions = bankTransactions.filter(row => row.direction === 'income' || expenseKeys.has(row.id))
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
          <FinanceOverviewLink />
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

      <section className="card">
        <Tabs defaultValue="transactions">
          <TabsList aria-label="Transaction history">
            <TabsTrigger value="transactions">Transactions</TabsTrigger>
            <TabsTrigger value="receipts">Bank receipts</TabsTrigger>
          </TabsList>
          <TabsContent value="transactions">
            <ExpenseList expenses={allExpenses} transactions={linkedTransactions} editableIds={new Set(expenses.map(row => row.id))} currency={currency} showFilters />
          </TabsContent>
          <TabsContent value="receipts">
            <p className="muted settings-desc">Original bank SMS, including payments excluded from your spending totals.</p>
            <ExpenseList expenses={[]} transactions={bankTransactions} currency={currency} showFilters readOnly />
          </TabsContent>
        </Tabs>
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
