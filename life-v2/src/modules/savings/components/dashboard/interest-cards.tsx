"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMNT, formatPercent } from "@/lib/format";
import { effectiveMonthlyRatePercent, type ProjectionResult } from "@/modules/savings/lib/calc";

type Props = {
  projection: ProjectionResult;
  annualRate: number;
  monthlyRate: number;
  effectiveAnnualRate: number;
  taxRate: number;
  totalInterestEarned: number;
};

export function InterestCards({
  projection,
  annualRate,
  monthlyRate,
  effectiveAnnualRate,
  taxRate,
  totalInterestEarned,
}: Props) {
  const compound = monthlyRate > 0;
  const thisYearNet = estimateYearNet(projection);
  const taxThisMonth =
    Math.round((projection.thisMonthGross - projection.thisMonthNet) * 100) / 100;
  const netMonthly = round2(monthlyRate * (1 - taxRate / 100));

  const cards = compound
    ? [
        {
          title: "Daily interest",
          value: formatMNT(projection.dailyInterestNow),
          sub: "What the bank shows today",
          tone: "green" as const,
        },
        {
          title: "Monthly rate",
          value: formatPercent(monthlyRate),
          sub: `Nominal ${formatPercent(annualRate)} · effective ${formatPercent(effectiveAnnualRate)}`,
          tone: "green" as const,
        },
        {
          title: "This month",
          value: formatMNT(projection.thisMonthNet),
          sub: (
            <>
              Gross {formatMNT(projection.thisMonthGross)} ·{" "}
              <span className="text-red-400">tax −{formatMNT(taxThisMonth)}</span>
            </>
          ),
          tone: "green" as const,
        },
        {
          title: "This term payout",
          value:
            projection.termPayout != null
              ? formatMNT(projection.termPayout, { compact: true })
              : "—",
          sub: projection.termEndDate
            ? `${projection.termMonths}-month term · credited monthly through ${projection.termEndDate.slice(0, 7)}`
            : "Balance after this term’s monthly compounding",
          tone: "green" as const,
        },
        {
          title: "At retirement",
          value: formatMNT(projection.finalBalance, { compact: true }),
          sub: (
            <>
              Interest {formatMNT(projection.totalInterest, { compact: true })} · contrib{" "}
              {formatMNT(projection.totalContributions, { compact: true })}
            </>
          ),
          tone: "green" as const,
        },
        {
          title: "This year (est.)",
          value: formatMNT(thisYearNet),
          sub: `Net after ${formatPercent(taxRate, 0)} tax · ${formatPercent(netMonthly)} effective / mo`,
          tone: "neutral" as const,
        },
        {
          title: "Interest earned (logged)",
          value: formatMNT(totalInterestEarned),
          sub: "Manual tracker — optional",
          tone: "neutral" as const,
        },
      ]
    : [
        {
          title: "Daily interest",
          value: formatMNT(projection.dailyInterestNow),
          sub: "Accrues every day on principal",
          tone: "green" as const,
        },
        {
          title: "This month",
          value: formatMNT(projection.thisMonthNet),
          sub: (
            <>
              Gross {formatMNT(projection.thisMonthGross)} ·{" "}
              <span className="text-red-400">tax −{formatMNT(taxThisMonth)}</span>
            </>
          ),
          tone: "green" as const,
        },
        {
          title: "This year (est.)",
          value: formatMNT(thisYearNet),
          sub: "Net interest if balance compounds ~12 mo",
          tone: "neutral" as const,
        },
        {
          title: "At retirement",
          value: formatMNT(projection.finalBalance, { compact: true }),
          sub: (
            <>
              Interest {formatMNT(projection.totalInterest, { compact: true })} · contrib{" "}
              {formatMNT(projection.totalContributions, { compact: true })}
            </>
          ),
          tone: "green" as const,
        },
        {
          title: "Effective monthly",
          value: formatPercent(effectiveMonthlyRatePercent(annualRate, taxRate)),
          sub: `After ${formatPercent(taxRate, 0)} tax on interest`,
          tone: "neutral" as const,
        },
        {
          title: "Interest earned (logged)",
          value: formatMNT(totalInterestEarned),
          sub: "Manual tracker — optional",
          tone: "neutral" as const,
        },
      ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
      {cards.map((c) => (
        <Card key={c.title} className="bg-zinc-900/40">
          <CardHeader className="p-4 pb-1">
            <CardTitle className="text-xs">{c.title}</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <p
              className={`text-lg sm:text-xl font-semibold tabular-nums ${
                c.tone === "green" ? "text-emerald-400" : "text-zinc-50"
              }`}
            >
              {c.value}
            </p>
            <p className="mt-1 text-[11px] text-zinc-500 leading-snug">{c.sub}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function estimateYearNet(p: ProjectionResult): number {
  const slice = p.months.slice(1, 13);
  if (slice.length === 0) return 0;
  return Math.round(slice.reduce((s, m) => s + m.netInterest, 0) * 100) / 100;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
