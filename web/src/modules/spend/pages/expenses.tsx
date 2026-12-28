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
  const linkedTransactions = bankTransactions.filter(row => row.direction === 'income' || expenseKeys.has(row.id) || (row.missingAmount ?? 0) > 0)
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
            <p className="eyebrow">Түүх</p>
            <h1>Гүйлгээ</h1>
          </div>
          <FinanceOverviewLink />
        </div>
        <div className="header-stats">
          <div className="header-stat"><span className="muted">Банкны мөнгө SMS</span><strong>{formatMoney(incomeTotal, currency, { precise: true })}</strong></div>
          <div className="header-stat"><span className="muted">Мөнгө гаргах · банк SMS</span><strong>{formatMoney(outgoingTotal, currency, { precise: true })}</strong></div>
          <div className="header-stat">
            <span className="muted">
              {archives.length > 0 ? 'Цэвэр зардал · энэ тойрог' : 'Цэвэр зардал · амьдралын хугацаа'}
            </span>
            <strong>{formatMoney(spendTotal, currency)}</strong>
          </div>
          {archives.length > 0 && (
            <div className="header-stat">
              <span className="muted">Цэвэр зардал · амьдралын хугацаа</span>
              <strong>{formatMoney(lifetimeSpend, currency)}</strong>
            </div>
          )}
          {savingsTotal > 0 && (
            <div className="header-stat">
              <span className="muted">Санхүүжилтийн төлөө</span>
              <strong>{formatMoney(savingsTotal, currency)}</strong>
            </div>
          )}
        </div>
      </header>

      <TrackingPausedBanner />

      <SavingsReminders />

      <section className="card">
        <Tabs defaultValue="transactions">
          <TabsList aria-label="Гүйлгээний түүх">
            <TabsTrigger value="transactions">Гүйлгээ</TabsTrigger>
            <TabsTrigger value="receipts">Банкны хүлээн</TabsTrigger>
          </TabsList>
          <TabsContent value="transactions">
            <ExpenseList expenses={allExpenses} transactions={linkedTransactions} editableIds={new Set(expenses.map(row => row.id))} currency={currency} showFilters />
          </TabsContent>
          <TabsContent value="receipts">
            <p className="muted settings-desc">Таны зарцуулалтын нийлбэрээс хасагдсан төлбөрүүдийг багтаасан анхны банк SMS.</p>
            <ExpenseList expenses={[]} transactions={bankTransactions} currency={currency} showFilters readOnly />
          </TabsContent>
        </Tabs>
      </section>

      {archives.length > 0 && (
        <section className="card archive-card">
          <div className="card-header">
            <h2>
              <Archive size={16} /> Өнгөрсөн циклүүд
            </h2>
            <span className="muted">
              {archives.length} архивлагдсан
            </span>
          </div>
          <p className="muted settings-desc">
            Шинэ өнөөгийн тэнцлийг тогтооход хаагдсан. Зөвхөн унших боломжтой - тэдгээрийг өнөөдрийн өдөр тутмын зардал эсвэл үлдэгдэлд тооцохгүй.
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
                        {archive.expenses.length} зүйл
                        {archive.expenses.length === 1 ? '' : 's'} ·{' '}
                        {formatMoney(spend, currency)}
                        {' · архивлагдсан '}
                        {format(
                          parseISO(archive.archivedAt),
                          "yyyy.MM.dd",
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
