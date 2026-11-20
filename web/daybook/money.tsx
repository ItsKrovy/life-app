import { lazy, Suspense, useState } from 'react'
import { ArrowDownLeft, ArrowDownRight, ArrowRightLeft, CalendarDays, Check, Plus, Search } from 'lucide-react'
import { allowance, balance, bills, mnt, time, todaySpent, type Transaction } from './model'
import { EmptyState, PageTitle, ProgressStrip, TextLink } from './primitives'
import { ChartBoundary } from './chart-state'

const filters = ['All', 'Expense', 'Income', 'Transfer'] as const
const transactionIcons = { Expense: ArrowDownRight, Income: ArrowDownLeft, Transfer: ArrowRightLeft }
const SpendingChart = lazy(() => import('./spending-chart'))

function Ledger({ transactions }: { transactions: Transaction[] }) {
  const [selected, setSelected] = useState<typeof filters[number]>('All')
  const [query, setQuery] = useState('')
  const visible = transactions.filter(tx => (selected === 'All' || tx.kind === selected) && `${tx.title} ${tx.category}`.toLowerCase().includes(query.trim().toLowerCase()))
  const days = Array.from(new Set(visible.map(tx => tx.day))).sort((a, b) => b - a)
  return <section aria-labelledby="ledger-heading" className="ledger">
    <div className="ledger-top"><h2 className="editorial-heading" id="ledger-heading">Transaction ledger</h2><label className="filter-search"><Search size={16} /><input type="search" aria-label="Search transactions" placeholder="Search transactions…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
    <div className="filter-row" aria-label="Filter by transaction type">{filters.map(item => <button key={item} type="button" aria-pressed={selected === item} onClick={() => setSelected(item)}>{item === 'All' ? 'All activity' : item === 'Transfer' ? 'Transfers' : item === 'Expense' ? 'Expenses' : 'Income'}</button>)}</div>
    {!days.length && <EmptyState>No transactions match these filters.</EmptyState>}
    {days.map(day => <section className="ledger-day" key={day} aria-label={`${day} October`}><h3><CalendarDays size={14} /> {day === 21 ? 'Today · 21 October' : `${day} October`}</h3><ul>{visible.filter(tx => tx.day === day).sort((a, b) => b.minute - a.minute).map(tx => {
      const Icon = transactionIcons[tx.kind]
      return <li key={tx.id}><span className="transaction-icon" data-kind={tx.kind}><Icon size={17} /></span><span className="attention-title"><b>{tx.title}</b><small>{tx.category} · {time(tx.minute)}</small></span><span className="transaction-value" data-kind={tx.kind}><b>{tx.kind === 'Expense' ? '−' : tx.kind === 'Income' ? '+' : ''}{mnt(tx.amount)}</b><small>{tx.kind}</small></span></li>
    })}</ul></section>)}
  </section>
}

function Obligations({ paid, toggleBill }: { paid: string[]; toggleBill: (id: string) => void }) {
  const outstanding = bills.filter(bill => !paid.includes(bill.id))
  const settled = bills.filter(bill => paid.includes(bill.id))
  return <div className="bills-workspace"><aside className="bills-total"><p className="eyebrow">October obligations</p><p className="bills-number">{mnt(outstanding.reduce((total, bill) => total + bill.amount, 0))}</p><p>{outstanding.length ? `${outstanding.length} unpaid · ${outstanding.filter(bill => bill.day < 21).length} overdue` : 'All recorded bills paid'}</p></aside><section aria-labelledby="bills-heading"><div className="section-top"><h2 id="bills-heading">Payment schedule</h2></div>
    <ul className="bill-list">{[...outstanding, ...settled].map(bill => {
      const isPaid = paid.includes(bill.id)
      return <li key={bill.id} data-paid={isPaid}><div className="bill-date"><b>{bill.day}</b><span>OCT</span></div><span className="attention-title"><b>{bill.name}</b><small>{bill.detail}</small><small data-overdue={!isPaid && bill.day <= 21}>{isPaid ? 'Paid' : bill.day < 21 ? 'Overdue' : bill.day === 21 ? 'Due today' : bill.day === 22 ? 'Due tomorrow' : 'Upcoming'}</small></span><b className="bill-value">{mnt(bill.amount)}</b><button className="quiet-button" type="button" aria-label={`${isPaid ? 'Mark unpaid' : 'Mark paid'}: ${bill.name}`} onClick={() => toggleBill(bill.id)}>{isPaid ? <><Check size={14} /> Undo</> : 'Mark paid'}</button></li>
    })}</ul>
  </section></div>
}

export function Money({ view, transactions, paid, onExpense, toggleBill }: { view: 'money' | 'bills' | 'transactions'; transactions: Transaction[]; paid: string[]; onExpense: () => void; toggleBill: (id: string) => void }) {
  const spent = todaySpent(transactions)
  return <>
    <PageTitle number="02" label="The ledger" title="Money" description="Your spending cycle, daily allowance and commitments." action={<button className="solid-button" type="button" onClick={onExpense}><Plus size={17} /> Log expense</button>} />
    <nav className="subnav" aria-label="Money views"><a href="#money" aria-current={view === 'money' ? 'page' : undefined}>Overview</a><a href="#transactions" aria-current={view === 'transactions' ? 'page' : undefined}>Transactions</a><a href="#bills" aria-current={view === 'bills' ? 'page' : undefined}>Bills</a></nav>
    {view === 'money' && <>
      <div className="money-workspace">
        <section className="money-cycle" aria-labelledby="money-cycle-heading">
          <p className="eyebrow">5–30 October</p><h2 id="money-cycle-heading" className="editorial-heading">Cycle balance</h2><p className="money-number">{mnt(balance(transactions))}</p>
          <ProgressStrip value={64} />
          <p className="cycle-caption"><span>Day 16 of 25</span><span>9 days to reset</span></p>
          <dl><div><dt>{spent > allowance ? 'Over today’s allowance' : 'Available today'}</dt><dd>{mnt(Math.abs(allowance - spent))}</dd></div><div><dt>Spent today</dt><dd>{mnt(spent)}</dd></div><div><dt>Unpaid bills</dt><dd>{mnt(bills.filter(bill => !paid.includes(bill.id)).reduce((total, bill) => total + bill.amount, 0))}</dd></div></dl>
        </section>
        <ChartBoundary transactions={transactions}><Suspense fallback={<section aria-busy="true"><h2 className="editorial-heading">A week in spending</h2><div className="chart-frame chart-loading" role="status">Loading spending history…</div></section>}><SpendingChart transactions={transactions} /></Suspense></ChartBoundary>
      </div>
      <div className="overview-next"><TextLink to="transactions">Explore the transaction ledger</TextLink><TextLink to="bills">See payment schedule</TextLink></div>
    </>}
    {view === 'transactions' && <Ledger transactions={transactions} />}
    {view === 'bills' && <Obligations paid={paid} toggleBill={toggleBill} />}
  </>
}
