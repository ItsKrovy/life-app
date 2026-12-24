import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney, formatShortAmount } from "@/modules/spend/lib/format";

export default function Trend({
  series,
  currency,
}: {
  currency: string;
  series: { label: string; amount: number }[];
}) {
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });
  const max = Math.max(...series.map((day) => day.amount), currency === "MNT" ? 1000 : 4);
  const scale = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = (Math.ceil((max / 4 / scale) * 2) * scale) / 2;
  const ticks = [0, 1, 2, 3, 4].map((n) => n * step);
  const tick = { fill: "var(--muted-foreground)", fontSize: 12, fontWeight: 550 };
  return (
    <div className="chart" role="group" aria-label="Өдөр тус бүрийн зарлага">
      <ul className="sr-only">
        {series.map((point) => (
          <li key={point.label}>
            {point.label} · {money(point.amount)}
          </li>
        ))}
      </ul>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={series} margin={{ top: 12, right: 20, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="daily-spend-area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--blue)" stopOpacity={0.26} />
              <stop offset="100%" stopColor="var(--blue)" stopOpacity={0.015} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--grid)" strokeDasharray="4 4" vertical={false} />
          <XAxis
            dataKey="label"
            interval="preserveStartEnd"
            minTickGap={18}
            tick={tick}
            tickLine={false}
            axisLine={false}
            tickMargin={12}
          />
          <YAxis
            width={48}
            ticks={ticks}
            domain={[0, step * 4]}
            tick={tick}
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            tickFormatter={(value: number) => (value < 1000 ? String(value) : formatShortAmount(value))}
          />
          <Tooltip
            cursor={{ stroke: "var(--blue)", strokeDasharray: "4 4" }}
            isAnimationActive={false}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div className="tip">
                  {label} · <b>{money(Number(payload[0].value))}</b>
                </div>
              ) : null
            }
          />
          <Area
            type="monotone"
            dataKey="amount"
            name="Зарлага"
            stroke="var(--blue)"
            strokeWidth={3}
            fill="url(#daily-spend-area)"
            isAnimationActive={false}
            activeDot={{ r: 5, strokeWidth: 3, stroke: "var(--surface)" }}
            dot={series.length === 7 ? { r: 3.5, fill: "var(--surface)", strokeWidth: 2.5 } : false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
