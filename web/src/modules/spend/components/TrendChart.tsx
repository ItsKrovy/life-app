import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatMoney } from '../lib/format'

interface Point {
  label: string
  total: number
}

interface TrendChartProps {
  data: Point[]
  currency?: string
  dailyLimit?: number
}

export function TrendChart({
  data,
  currency = 'MNT',
  dailyLimit,
}: TrendChartProps) {
  if (data.every((d) => d.total === 0)) {
    return (
      <div className="chart-empty">
        Энэ хугацаанд хараахан зардал байхгүй. Тенденцийг харахын тулд зардал нэмнэ үү.
      </div>
    )
  }

  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height={240}>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.45} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--life-grid)" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={52}
            tickFormatter={(v: number) =>
              formatMoney(v, currency, { compact: true })
            }
          />
          <Tooltip
            contentStyle={{
              background: '#0f172a',
              border: '1px solid rgba(148,163,184,0.2)',
              borderRadius: 10,
              color: '#f8fafc',
            }}
            formatter={(value) => [
              formatMoney(Number(value ?? 0), currency),
              'Зарлага',
            ]}
          />
          {dailyLimit != null && dailyLimit > 0 && (
            <ReferenceLine
              y={dailyLimit}
              stroke="var(--v2-amber)"
              strokeDasharray="6 4"
              strokeWidth={1.5}
            />
          )}
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="total"
            stroke="var(--chart-1)"
            strokeWidth={2.5}
            fill="url(#spendFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
