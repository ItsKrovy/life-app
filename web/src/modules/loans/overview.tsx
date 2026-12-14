import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Landmark } from "lucide-react";
import { useAppData } from "@/modules/spend/hooks/useFinance";
import { activeLoans, daysUntilDue, loanLabel, loanReminderDue, sortByDueDate, summarizeLoans } from "@/modules/spend/lib/loans";
import { formatMoney } from "@/modules/spend/lib/format";
import type { Loan } from "@/modules/spend/types";
import { nowInTimeZone } from "@/lib/timezone";

export function loanStatus(loan: Loan, now: Date) {
  const days = daysUntilDue(loan.dueDate, now);
  if (days < 0) return `Хугацаа ${Math.abs(days)} хоног хэтэрсэн`;
  if (days === 0) return "Өнөөдөр төлөх";
  return `${days} хоног үлдсэн`;
}

export function LoanOverview({ loans, currency, now, cycle, compact = false }: {
  loans: Loan[];
  currency: string;
  now: Date;
  cycle?: { endDate: string; cash: number };
  compact?: boolean;
}) {
  const open = sortByDueDate(activeLoans(loans));
  const next = open.find(loan => loanReminderDue(loan, now)) ?? open[0];
  const totals = summarizeLoans(loans, now, cycle);
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });
  return <section className={compact ? "grid gap-1" : "grid gap-2 rounded-xl border bg-card p-4 text-card-foreground"}>
    {!compact && <Link to="/$module" params={{ module: "loans" }} className="flex w-fit items-center gap-2 text-sm font-semibold hover:underline">
      <Landmark size={16} /> Зээл <ArrowUpRight size={14} />
    </Link>}
    <strong className="text-xl tabular-nums">{money(totals.outstanding)}</strong>
    {next ? <>
      <p className={loanReminderDue(next, now) ? "font-semibold text-destructive" : "text-muted-foreground"}>
        {loanLabel(next)} · {loanStatus(next, now)}
      </p>
      {!compact && <p className="text-muted-foreground">7 хоногт төлөх {money(totals.dueSoonAmount)} · Хугацаа хэтэрсэн {totals.overdueCount}</p>}
      {totals.remainingAfterLoans !== null && <p className="text-muted-foreground">
        {totals.remainingAfterLoans < 0 ? `Мөчлөгийн зээлийн төлөлтөд ${money(-totals.remainingAfterLoans)} дутна`
          : `Мөчлөгийн зээлд нөөцөлсний дараа ${money(totals.remainingAfterLoans)}`}
      </p>}
    </> : <p className="text-muted-foreground">Төлөх үлдэгдэлтэй зээл алга.</p>}
  </section>;
}

export function LoanWidget() {
  const { data } = useAppData();
  return <LoanOverview loans={data.loans} currency={data.settings.currency} now={nowInTimeZone()} compact />;
}
