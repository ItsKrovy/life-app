import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { formatMoney } from "@/modules/spend/lib/format";
import { estimateLabel } from "./lib/calc";
import { formatPeriod } from "./lib/period";
import { AUTO_COVER_HORIZON_DAYS, type BillAdvice } from "./lib/advice";

export function dueText(days: number) {
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

export function billCoveragePercent(amount: number, allocated: number | null) {
  if (allocated === null || !Number.isFinite(amount) || !Number.isFinite(allocated)) return null;
  if (amount <= 0) return 100;
  return Math.min(100, Math.max(0, allocated / amount * 100));
}

type CoverageStyle = CSSProperties & {
  "--bill-coverage-width": string;
  "--bill-coverage-color": string;
};

function coverageStyle(percent: number | null): CoverageStyle | undefined {
  if (percent === null) return undefined;
  // Move continuously from red through amber to green as funding increases.
  const hue = Math.round(percent * 1.2);
  return {
    "--bill-coverage-width": `${percent}%`,
    "--bill-coverage-color": `hsl(${hue} 68% 45%)`,
  };
}

export function billGuidance(advice: BillAdvice) {
  const first = advice.marked[0];
  if (!first) {
    if (advice.reservedFund.status === "no_cycle") {
      return "Start a financial cycle to hold essential bills out of your balance.";
    }
    if (advice.reservedFund.status === "incomplete") {
      return "Some essential bill estimates are unavailable, so the hold is incomplete.";
    }
    const fundShort = advice.reservedFund.shortfall ?? 0;
    if (fundShort > 0 && advice.reservedFund.required != null) {
      return `Essential bills hold ${formatMoney(advice.reservedFund.required, "MNT")} from your balance, and the fund is short by ${formatMoney(fundShort, "MNT")}. No other bills need cover.`;
    }
    if ((advice.reservedFund.required ?? 0) > 0) {
      return "Essential bills are already held in the Reserved Fund. Bill commitments track the other bills.";
    }
    return "No bills to cover in this cycle.";
  }
  const fundShort = advice.reservedFund.shortfall ?? 0;
  if (fundShort > 0 && (advice.shortfall ?? 0) === 0 && advice.reservedFund.required != null) {
    return `Essential bills hold ${formatMoney(advice.reservedFund.required, "MNT")} from your balance, and the fund is short by ${formatMoney(fundShort, "MNT")}.`;
  }
  const when = dueText(first.daysUntil);
  if (advice.shortfall === null || advice.marked.some((bill) => bill.coverage === "unknown")) return `Your bill is ${when}. Set or update the MNT spending balance and FX estimate to check coverage.`;
  if (advice.shortfall === 0 && advice.spendableAfterBills === 0) return `Your bill is ${when} — commitments are covered exactly and spendable after commitments is ${formatMoney(0, "MNT")}.`;
  if (advice.shortfall === 0) return `Your bill is ${when} — spendable after commitments is ${formatMoney(advice.spendableAfterBills ?? 0, "MNT")}.`;
  const unfunded = advice.marked.filter((bill) => (bill.shortfall ?? 0) > 0);
  const missed = unfunded.find((bill) => bill.achievableByDue === false);
  if (missed) return `${missed.name} is ${dueText(missed.daysUntil)} — the current zero-spend pace cannot fund it alongside earlier commitments within the recorded funding window. Total shortfall: ${formatMoney(advice.shortfall ?? 0, "MNT")}.`;
  if (advice.zeroSpendDays !== null && unfunded.every((bill) => bill.achievableByDue === true)) {
    const target = advice.marked.length === 1 ? "it" : "all marked bills by their deadlines";
    return `Your bill is ${when} — ${advice.zeroSpendDays} zero-spend day${advice.zeroSpendDays === 1 ? "" : "s"} will cover ${target}, assuming a constant daily plan and no additional discretionary spending through ${advice.fundingEnd}.`;
  }
  if (advice.dailyPlan !== null) return "Recovery coverage is unknown. Set an active balance and cycle end to establish the funding window; future income is not assumed.";
  return `Marked bills are short by ${formatMoney(advice.shortfall ?? 0, "MNT")}. Set a daily spending plan to estimate recovery time.`;
}

export function BillSpendCard({ advice }: { advice: BillAdvice }) {
  const first = advice.marked[0];
  const urgent = advice.marked.some(
    (bill) => bill.daysUntil < 0 || (bill.shortfall ?? 0) > 0 && bill.achievableByDue === false,
  );
  const actionable = advice.marked.some(
    (bill) => (bill.shortfall ?? 0) > 0 && bill.achievableByDue === true,
  );
  const guidance = billGuidance(advice);
  return (
    <section
      className={`v2-bill-card p-5 ${urgent ? "critical" : actionable ? "warning" : ""}`}
      aria-label="Marked bill commitments"
      role={urgent ? "alert" : "region"}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-accent text-accent-foreground">
          <CalendarClock className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="life-eyebrow">Reserved Fund</p>
          <h2 className="mt-1 font-semibold">{first ? "Bill commitments" : "No other bills to cover"}</h2>
        </div>
        <Link to="/$module" params={{ module: "subscriptions" }} className="inline-flex items-center gap-1 text-sm font-medium text-accent-foreground">
          Manage <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {first && (
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          {advice.marked.map((bill) => {
            const covered = billCoveragePercent(bill.amount, bill.allocated);
            const coverageLabel = covered === null ? "Coverage unavailable" : `${Math.round(covered)}% covered`;
            return (
              <div
                key={bill.occurrenceId}
                className={`v2-bill-coverage ${covered === null ? "unknown" : ""}`}
                style={coverageStyle(covered)}
              >
                <div className="v2-bill-coverage-fill" aria-hidden="true" />
                <div className="relative z-1 flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{bill.name}</p>
                    <p className="text-xs text-muted-foreground">{dueText(bill.daysUntil)}{bill.inReservedFund ? " · essential, estimate still open" : bill.essential ? " · essential, not in this cycle's fund" : " · counts toward your spending limit"}</p>
                    {bill.periodStart && bill.periodEnd && (
                      <p className="text-xs text-muted-foreground">Covers {formatPeriod(bill.periodStart, bill.periodEnd)}</p>
                    )}
                    <span className="sr-only">{coverageLabel}</span>
                  </div>
                  <p className="font-mono font-semibold tabular-nums">{estimateLabel(bill.amount)}</p>
                </div>
              </div>
            );
          })}
          <p className="text-sm text-foreground">{guidance}</p>
          {advice.markedCount > 1 && <p className="text-xs text-muted-foreground">Combined commitment: {advice.markedTotal === null ? "unavailable" : formatMoney(advice.markedTotal, "MNT")}.</p>}
        </div>
      )}
      {!first && <p className="mt-3 text-sm text-muted-foreground">{guidance}</p>}
      {advice.reservedFund.required != null && (
        <p className="mt-3 text-xs text-muted-foreground">
          Reserved Fund: {formatMoney(advice.reservedFund.required, "MNT")} still held{advice.reservedFund.funded === null
            ? " · funding unavailable."
            : ` · ${formatMoney(advice.reservedFund.funded, "MNT")} funded from your balance${(advice.reservedFund.drawn ?? 0) > 0 ? ` · ${formatMoney(advice.reservedFund.drawn ?? 0, "MNT")} drawn` : ""} · ${formatMoney(advice.reservedFund.shortfall ?? 0, "MNT")} short.`}
        </p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Essential charges draw the Reserved Fund and stay out of the daily spending limit. Bill commitments track the other bills, and those charges count toward the limit.</p>
    </section>
  );
}
