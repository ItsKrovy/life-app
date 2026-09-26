"use client";

import { motion } from "framer-motion";
import { TrendingUp, Calendar, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatMNT, formatPercent } from "@/lib/format";
import type { ProjectionResult } from "@/modules/savings/lib/calc";
import type { MonthlyAccrual } from "@/modules/savings/lib/interest-accrual";

type Props = {
  balance: number;
  projection: ProjectionResult;
  annualRate: number;
  monthlyRate: number;
  effectiveAnnualRate: number;
  targetAge: number;
  monthlyContribution?: number;
  productName?: string;
  accrual: MonthlyAccrual;
};

export function BalanceCard({
  balance,
  projection,
  annualRate,
  monthlyRate,
  effectiveAnnualRate,
  targetAge,
  monthlyContribution = 0,
  productName,
  accrual,
}: Props) {
  const yearsLeft = projection.yearsToRetirement;
  const age = projection.ageNow;
  const compound = monthlyRate > 0;

  return (
    <Card className="v2-savings-balance relative overflow-hidden">
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-violet-500/10 blur-3xl" />
      <CardContent className="relative p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-violet-300 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Current balance
            </p>
            <motion.p
              key={balance}
              initial={{ opacity: 0.4, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-2 text-3xl sm:text-4xl md:text-5xl font-semibold tracking-tight text-foreground tabular-nums"
            >
              {formatMNT(balance)}
            </motion.p>
            <p className="mt-2 text-sm text-zinc-400">
              {productName ? `${productName} · ` : ""}
              {compound
                ? `${formatPercent(monthlyRate)} / mo · ${formatPercent(annualRate)} nominal · ${formatPercent(effectiveAnnualRate)} effective`
                : `${formatPercent(annualRate)} APR`}{" "}
              · after 10% interest tax
            </p>
          </div>
          <div className="rounded-2xl bg-violet-500/10 border border-violet-500/25 p-3">
            <TrendingUp className="h-6 w-6 text-violet-300" />
          </div>
        </div>

        <div
          className={`mt-6 grid grid-cols-2 gap-3 ${
            compound ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4"
          }`}
        >
          {compound ? (
            <>
              <Stat
                label="Daily interest"
                value={formatMNT(projection.dailyInterestNow)}
                accent
              />
              <Stat
                label="Accrued this month (net est.)"
                value={accrual.netAccrued == null ? "Needs opening balance" : formatMNT(accrual.netAccrued)}
                accent
              />
              <Stat
                label="This term payout"
                value={
                  projection.termPayout != null
                    ? formatMNT(projection.termPayout, { compact: true })
                    : "—"
                }
                accent
              />
              <Stat
                label="Term ends"
                value={
                  projection.termEndDate
                    ? projection.termEndDate.slice(0, 7)
                    : `${projection.termMonths} mo`
                }
              />
            </>
          ) : (
            <>
              <Stat
                label="Daily interest"
                value={formatMNT(projection.dailyInterestNow)}
                accent
              />
              <Stat
                label="Accrued this month (net est.)"
                value={accrual.netAccrued == null ? "Needs opening balance" : formatMNT(accrual.netAccrued)}
                accent
              />
              <Stat
                label="Projected month-end payout"
                value={accrual.projectedNet == null ? "—" : formatMNT(accrual.projectedNet)}
              />
            </>
          )}
          <Stat
            label={`Age → ${targetAge}`}
            value={`${age.toFixed(1)} · ${yearsLeft.toFixed(1)}y left`}
            icon={<Calendar className="h-3 w-3" />}
          />
        </div>
        {compound && monthlyContribution > 0 && (
          <p className="mt-3 text-xs text-zinc-500">
            Extra monthly deposit{" "}
            {formatMNT(monthlyContribution, { decimals: 0 })} is added before
            each month’s interest.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  value,
  accent,
  icon,
}: {
  label: string;
  value: string;
  accent?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl bg-black/30 border border-zinc-800/80 px-3 py-2.5">
      <p className="text-[11px] uppercase tracking-wide text-zinc-500 flex items-center gap-1">
        {icon}
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-semibold tabular-nums ${
          accent ? "text-violet-300" : "text-zinc-100"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
