import { memo } from 'react'
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { allowance, mnt, type Transaction } from './model'
import { DailyTotals, weekOfSpending } from './chart-state'

export default memo(function SpendingChart({ transactions }: { transactions: Transaction[] }) {
  const data = weekOfSpending(transactions)
  return <figure className="spending-chart" aria-labelledby="spending-history">
    <figcaption><h2 id="spending-history" className="editorial-heading">A week in spending</h2><p>15–21 October · Expenses only</p></figcaption>
    <div className="chart-frame">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart accessibilityLayer data={data} margin={{ top: 11, right: 9, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--rule)" vertical={false} />
          <YAxis width={45} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickFormatter={n => `${n / 1000}k`} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickMargin={10} />
          <Tooltip cursor={{ fill: 'var(--surface)' }} contentStyle={{ background: 'var(--well)', borderColor: 'var(--rule)', borderRadius: 7 }} itemStyle={{ color: 'var(--ink)' }} formatter={value => [mnt(Number(value)), 'Spent']} labelFormatter={value => `October ${value}`} />
          <ReferenceLine y={allowance} stroke="var(--accent)" strokeDasharray="4 4" ifOverflow="extendDomain" />
          <Bar dataKey="spent" name="Spent" fill="var(--olive)" radius={[3, 3, 0, 0]} maxBarSize={32} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
    <p className="chart-legend"><span /> Daily allowance · {mnt(allowance)}</p>
    <DailyTotals data={data} />
  </figure>
})
