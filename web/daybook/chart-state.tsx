import { Component, type ReactNode } from 'react'
import { mnt, type Transaction } from './model'

export const weekOfSpending = (transactions: Transaction[]) => Array.from({ length: 7 }, (_, i) => ({
  day: String(15 + i),
  spent: transactions.filter(t => t.kind === 'Expense' && t.day === 15 + i).reduce((sum, t) => sum + t.amount, 0),
}))

export function DailyTotals({ data, open }: { data: ReturnType<typeof weekOfSpending>; open?: boolean }) {
  return <details className="chart-details" open={open}><summary>Show daily totals</summary><ul>{data.map(row => <li key={row.day}><span>{row.day} Oct</span><b>{mnt(row.spent)}</b></li>)}</ul></details>
}

export class ChartBoundary extends Component<{ children: ReactNode; transactions: Transaction[] }, { unavailable: boolean }> {
  state = { unavailable: false }

  static getDerivedStateFromError() { return { unavailable: true } }

  render() {
    if (!this.state.unavailable) return this.props.children
    return <section className="spending-chart"><h2 className="editorial-heading">A week in spending</h2><p className="empty-state" role="status">The chart is unavailable. Daily totals are still available.</p><DailyTotals data={weekOfSpending(this.props.transactions)} open /></section>
  }
}
