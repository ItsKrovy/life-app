import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { getCategory, type CategoryId } from '../types'
import { formatMoney } from '../lib/format'
import { useSettings } from '../hooks/useFinance'

interface Slice {
  category: CategoryId
  total: number
}

interface CategoryChartProps {
  data: Slice[]
  currency?: string
  empty?: string
}

export function CategoryChart({
  data,
  currency = 'MNT',
  empty = 'Category breakdown appears once you log expenses this month.',
}: CategoryChartProps) {
  const { data: settings } = useSettings()
  if (data.length === 0) {
    return <div className="chart-empty">{empty}</div>
  }

  const chartData = data.map((d) => ({
    name: getCategory(d.category, settings).label,
    value: d.total,
    color: getCategory(d.category, settings).color,
    emoji: getCategory(d.category, settings).emoji,
  }))

  const total = chartData.reduce((a, b) => a + b.value, 0)

  return (
    <div className="category-chart-layout">
      <div className="chart-box pie">
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie
            isAnimationActive={false}
              data={chartData}
              dataKey="value"
              nameKey="name"
              innerRadius={55}
              outerRadius={85}
              paddingAngle={3}
              stroke="none"
            >
              {chartData.map((entry) => (
                <Cell key={entry.name} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={{
                background: '#0f172a',
                border: '1px solid rgba(148,163,184,0.2)',
                borderRadius: 10,
                color: '#f8fafc',
              }}
              formatter={(value) => formatMoney(Number(value ?? 0), currency)}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="category-legend">
        {chartData.map((d) => (
          <li key={d.name}>
            <span className="legend-dot" style={{ background: d.color }} />
            <span className="legend-name">
              {d.emoji} {d.name}
            </span>
            <span className="legend-value">
              {formatMoney(d.value, currency)}
              <small>
                {' '}
                ({total > 0 ? ((d.value / total) * 100).toFixed(0) : 0}%)
              </small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
