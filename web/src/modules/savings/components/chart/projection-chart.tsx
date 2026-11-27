"use client";

import { useMemo, useRef } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { formatMNT, formatMNTShort } from "@/lib/format";
import type { ProjectionResult } from "@/modules/savings/lib/calc";

type Props = {
  base: ProjectionResult;
  foresee: ProjectionResult;
  hasForesee: boolean;
  withInflation: boolean;
  onInflationChange: (v: boolean) => void;
  birthday: string;
  chartId?: string;
  forExport?: boolean;
};

export function ProjectionChart({
  base,
  foresee,
  hasForesee,
  withInflation,
  onInflationChange,
  chartId = "projection-chart",
  forExport = false,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);

  const data = useMemo(() => {
    const map = new Map<
      string,
      { date: string; age: number; base: number; foresee: number; label: string }
    >();

    for (const m of base.months) {
      const bal = withInflation ? m.balanceReal : m.balance;
      map.set(m.date, {
        date: m.date,
        age: m.age,
        base: bal,
        foresee: bal,
        label: `Нас ${m.age.toFixed(1)}`,
      });
    }

    if (hasForesee) {
      for (const m of foresee.months) {
        const bal = withInflation ? m.balanceReal : m.balance;
        const existing = map.get(m.date);
        if (existing) {
          existing.foresee = bal;
        } else {
          map.set(m.date, {
            date: m.date,
            age: m.age,
            base: bal,
            foresee: bal,
            label: `Нас ${m.age.toFixed(1)}`,
          });
        }
      }
    }

    // Sample for performance: keep ~yearly + first/last, or every Nth if long
    const all = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (all.length <= 80) return all;
    const step = Math.ceil(all.length / 60);
    const sampled = all.filter((_, i) => i === 0 || i === all.length - 1 || i % step === 0);
    return sampled;
  }, [base.months, foresee.months, hasForesee, withInflation]);

  return (
    <Card className="overflow-hidden" id={chartId}>
      <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
        <div>
          <CardTitle className="text-foreground text-base font-semibold">
            Тэтгэвэрт гарах төлөвлөгөө
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Өдрийн үнэн зөв хослол · сарын хүүгийн албан татвар
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="inflation"
            checked={withInflation}
            onCheckedChange={onInflationChange}
          />
          <Label htmlFor="inflation" className="text-xs cursor-pointer">
            Реал (инфляци)
          </Label>
        </div>
      </CardHeader>
      <CardContent>
        <div ref={wrapRef} className="h-[300px] sm:h-[380px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="baseFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="foreseeFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-4)" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="var(--chart-4)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="age"
                type="number"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(v) => `${Number(v).toFixed(0)}`}
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                label={{ value: "Age", position: "insideBottomRight", offset: -4, fill: "var(--muted-foreground)", fontSize: 11 }}
              />
              <YAxis
                tickFormatter={(v) => formatMNTShort(Number(v)).replace(" ₮", "")}
                stroke="var(--muted-foreground)"
                fontSize={11}
                tickLine={false}
                width={52}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--popover)",
                  border: "1px solid var(--border)",
                  color: "var(--popover-foreground)",
                  borderRadius: 12,
                  fontSize: 12,
                }}
                labelFormatter={(_, payload) => {
                  const p = payload?.[0]?.payload;
                  return p ? `Нас ${Number(p.age).toFixed(1)} · ${p.date}` : "";
                }}
                formatter={(value, name) => [
                  formatMNT(Number(value)),
                  name === "base" ? "Current path" : "With Foresee",
                ]}
              />
              <Legend
                wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                formatter={(value) =>
                  value === "base" ? "Одоогийн зам" : "Foresee-тэй хамт"
                }
              />
              <ReferenceLine
                x={50}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                label={{ value: "50", fill: "var(--muted-foreground)", fontSize: 10, position: "insideTopLeft" }}
              />
              <ReferenceLine
                x={60}
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                label={{ value: "60", fill: "var(--muted-foreground)", fontSize: 10, position: "insideTopLeft" }}
              />
              <Area
                type="monotone"
                dataKey="base"
                stroke="var(--chart-2)"
                strokeWidth={2.5}
                fill="url(#baseFill)"
                dot={false}
                name="base"
                isAnimationActive={forExport ? false : "auto"}
              />
              {hasForesee && (
                <Line
                  type="monotone"
                  dataKey="foresee"
                  stroke="var(--chart-4)"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  dot={false}
                  name="foresee"
                  isAnimationActive={forExport ? false : "auto"}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-center">
          <MiniStat
            label="Тэтгэвэрт гарсан үед"
            value={formatMNT(withInflation ? base.finalBalanceReal : base.finalBalance, {
              compact: true,
            })}
          />
          <MiniStat
            label="Нийт хүү"
            value={formatMNT(base.totalInterest, { compact: true })}
          />
          {hasForesee && (
            <MiniStat
              label="Хөгжилтийг урьдчилан таамаглах"
              value={
                "+" +
                formatMNT(
                  (withInflation ? foresee.finalBalanceReal : foresee.finalBalance) -
                    (withInflation ? base.finalBalanceReal : base.finalBalance),
                  { compact: true }
                )
              }
              accent
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function MiniStat({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl bg-background/50 border border-border px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p
        className={`text-sm font-semibold tabular-nums ${
          accent ? "text-sky-400" : "text-emerald-400"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
