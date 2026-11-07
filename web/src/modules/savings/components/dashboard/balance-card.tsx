"use client";

import { motion } from "framer-motion";
import { TrendingUp, Calendar, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { formatMNT, formatPercent } from "@/lib/format";
import type { ProjectionResult } from "@/modules/savings/lib/calc";
import type { MonthlyAccrual } from "@/modules/savings/lib/interest-accrual";
import { formatCalendarDuration } from "@/modules/savings/lib/calendar-countdown";
import { useCalendarCountdown } from "@/modules/savings/hooks/use-calendar-countdown";

type Props = {
  balance: number;
  projection: ProjectionResult;
  annualRate: number;
  monthlyRate: number;
  effectiveAnnualRate: number;
  birthday: string;
  targetAge: number;
  timeZone: string;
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
  birthday,
  targetAge,
  timeZone,
  monthlyContribution = 0,
  productName,
  accrual,
}: Props) {
  const age = projection.ageNow;
  const compound = monthlyRate > 0;
  const countdown = useCalendarCountdown(birthday, targetAge, timeZone);

  return (
    <Card className="v2-savings-balance relative overflow-hidden">
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-accent blur-3xl" />
      <CardContent className="relative p-6 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-accent-foreground flex items-center gap-1.5">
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
            <p className="mt-2 text-sm text-muted-foreground">
              {productName ? `${productName} · ` : ""}
              {compound
                ? `${formatPercent(monthlyRate)} / mo · ${formatPercent(annualRate)} nominal · ${formatPercent(effectiveAnnualRate)} effective`
                : `${formatPercent(annualRate)} APR`}{" "}
              · after 10% interest tax
            </p>
          </div>
          <div className="rounded-2xl bg-accent border border-border p-3">
            <TrendingUp className="h-6 w-6 text-accent-foreground" />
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
            value={Number.isFinite(age) ? age.toFixed(1) : "Set birthday"}
            icon={<Calendar className="h-3 w-3" />}
          />
        </div>
        <CountdownDetail countdown={countdown} timeZone={timeZone} />
        {compound && monthlyContribution > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            Extra monthly deposit{" "}
            {formatMNT(monthlyContribution, { decimals: 0 })} is added before
            each month’s interest.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function CountdownDetail({
  countdown,
  timeZone,
}: {
  countdown: ReturnType<typeof useCalendarCountdown>;
  timeZone: string;
}) {
  if (countdown.status === "missing") {
    return (
      <div className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
        <p className="font-semibold text-amber-200">Retirement date not available</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Set a valid birthday and target retirement age to calculate the countdown.
        </p>
      </div>
    );
  }

  if (countdown.status === "reached") {
    return (
      <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
        <p className="text-lg font-semibold text-emerald-200">🎯 Retirement target is today</p>
        <p className="mt-1 text-xs text-muted-foreground">Target date: {countdown.targetDate}.</p>
      </div>
    );
  }

  if (countdown.status === "past") {
    return (
      <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
        <p className="text-lg font-semibold text-emerald-200">✓ Retirement target reached</p>
        <p className="mt-1 text-xs text-muted-foreground">
          The target date was {countdown.targetDate}. The countdown stops at zero.
        </p>
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-border bg-accent px-4 py-3">
      <p className="text-lg font-semibold tabular-nums text-accent-foreground sm:text-xl">
        ⏳ {countdown.daysRemaining.toLocaleString("en-US")} days remaining
      </p>
      <p className="mt-1 text-sm text-foreground">
        That’s approximately <strong>{formatCalendarDuration(countdown.duration)}</strong>.
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Today is day zero in {timeZone}. Calendar-day calculations account for varying month
        lengths and leap years. Target date: {countdown.targetDate}.
      </p>
    </div>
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
    <div className="rounded-xl bg-muted/50 border border-border/80 px-3 py-2.5">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
        {icon}
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-semibold tabular-nums ${
          accent ? "text-accent-foreground" : "text-foreground"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
