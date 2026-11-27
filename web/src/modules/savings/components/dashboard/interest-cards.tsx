"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMNT, formatPercent } from "@/lib/format";
import { effectiveMonthlyRatePercent, type ProjectionResult } from "@/modules/savings/lib/calc";
import type { MonthlyAccrual } from "@/modules/savings/lib/interest-accrual";

type Props = {
  projection: ProjectionResult;
  annualRate: number;
  monthlyRate: number;
  effectiveAnnualRate: number;
  taxRate: number;
  totalInterestEarned: number;
  accrual: MonthlyAccrual;
};

export function InterestCards({
  projection,
  annualRate,
  monthlyRate,
  effectiveAnnualRate,
  taxRate,
  totalInterestEarned,
  accrual,
}: Props) {
  const compound = monthlyRate > 0;
  const thisYearNet = estimateYearNet(projection);
  const netMonthly = round2(monthlyRate * (1 - taxRate / 100));
  const monthCards = [
    {
      title: "Энэ сард хуримтлагдсан (томоохон)",
      value: accrual.grossAccrued == null ? "Unknown" : formatMNT(accrual.grossAccrued),
      sub: accrual.unknownReason ?? `Through ${accrual.throughDate} · ${accrual.daysCalculated} calculated day${accrual.daysCalculated === 1 ? "" : "s"}`,
      tone: "green" as const,
    },
    {
      title: "Ойролцоогоор татвар",
      value: accrual.estimatedTax == null ? "Unknown" : `−${formatMNT(accrual.estimatedTax)}`,
      sub: `${formatPercent(taxRate, 0)} estimate · applied once when comparing gross and net`,
      tone: "neutral" as const,
    },
    {
      title: "Энэ сард хуримтлагдсан (чистай тооцоо)",
      value: accrual.netAccrued == null ? "Unknown" : formatMNT(accrual.netAccrued),
      sub: "Unpaid accrual · not included in principal",
      tone: "green" as const,
    },
    {
      title: "Сарын эцсийн төлбөрийн төлөвлөгөө",
      value: accrual.projectedNet == null ? "Unknown" : formatMNT(accrual.projectedNet),
      sub: "Assumes the reconstructed balance and configured rate continue; planned transfers excluded",
      tone: "neutral" as const,
    },
    {
      title: "Зээлийн төлбөр",
      value: formatMNT(accrual.creditedNet),
      sub: accrual.creditedDate ? `Actual bank credit posted ${accrual.creditedDate}` : "No actual credit recorded for this earning month",
      tone: "neutral" as const,
    },
  ];

  const groups = [
    {
      title: "Энэ сар",
      description: "Нэмэгдсэн хүү, тооцоолсон татвар, бодит зээл.",
      metrics: monthCards,
    },
    {
      title: "Өдөр тутмын орлого",
      description: "Таны хадгаламжийн өсөлтийн ард байгаа түвшин.",
      metrics: [
        {
          title: "Өдрийн хүү",
          value: formatMNT(projection.dailyInterestNow),
          sub: compound ? "What the bank shows today" : "Accrues every day on principal",
          tone: "green",
        },
        compound
          ? {
              title: "Сарын төлбөр",
              value: formatPercent(monthlyRate),
              sub: `Nominal ${formatPercent(annualRate)} · effective ${formatPercent(effectiveAnnualRate)}`,
              tone: "green",
            }
          : {
              title: "Сар бүр хүчин төгөлдөр",
              value: formatPercent(effectiveMonthlyRatePercent(annualRate, taxRate)),
              sub: `After ${formatPercent(taxRate, 0)} tax on interest`,
              tone: "neutral",
            },
      ],
    },
    {
      title: "Урьдчилан харах",
      description: "Таны одоогийн төлөвлөгөөний дагуу тооцоолсон үлдэгдэл болон орлого.",
      metrics: [
        ...(compound ? [{
          title: "Энэ хугацааны төлбөр",
          value: projection.termPayout != null
            ? formatMNT(projection.termPayout, { compact: true })
            : "—",
          sub: projection.termEndDate
            ? `${projection.termMonths}-month term · credited monthly through ${projection.termEndDate.slice(0, 7)}`
            : "Balance after this term’s monthly compounding",
          tone: "green",
        }] : []),
        {
          title: "Энэ жил (эс.)",
          value: formatMNT(thisYearNet),
          sub: compound
            ? `Net after ${formatPercent(taxRate, 0)} tax · ${formatPercent(netMonthly)} effective / mo`
            : "Net interest if balance compounds ~12 mo",
          tone: "neutral",
        },
        {
          title: "Тэтгэвэрт гарсан үед",
          value: formatMNT(projection.finalBalance, { compact: true }),
          sub: `Interest ${formatMNT(projection.totalInterest, { compact: true })} · contrib ${formatMNT(projection.totalContributions, { compact: true })}`,
          tone: "green",
        },
      ],
    },
    {
      title: "Таны бичлэгүүд",
      description: "Таны гарын авлагаар бүртгэсэн ашиг сонирхол.",
      metrics: [{
        title: "Тэмдэгдсэн хүү (засварлагдсан)",
        value: formatMNT(totalInterestEarned),
        sub: "Manual tracker — optional",
        tone: "neutral",
      }],
    },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold text-foreground">
          Нэг хараар хэмнэх
        </CardTitle>
        <CardDescription>Таны сонирхол, өсөлт, бүртгэл нэг газарт.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="divide-y divide-border">
          {groups.map((group) => (
            <section key={group.title} className="py-5 first:pt-2 last:pb-0">
              <h4 className="text-sm font-semibold text-foreground">{group.title}</h4>
              <p className="mt-1 text-xs text-muted-foreground">{group.description}</p>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
                {group.metrics.map((metric) => (
                  <div key={metric.title} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{metric.title}</dt>
                    <dd className={`mt-1 break-words text-lg font-semibold tabular-nums sm:text-xl ${
                      metric.tone === "green" ? "text-emerald-400" : "text-foreground"
                    }`}>
                      {metric.value}
                    </dd>
                    <dd className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {metric.sub}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </CardContent>
    </Card>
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
