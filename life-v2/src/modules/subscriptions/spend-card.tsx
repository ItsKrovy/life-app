import { FxWarning } from "./fx-warning";
import { estimateLabel } from "./lib/calc";
import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight } from "lucide-react";
import { formatMNT } from "@/lib/format";
import type { BillAdvice } from "./lib/advice";

export function BillSpendCard({ advice }: { advice: BillAdvice }) {
  if (!advice.next) return null;
  return (
    <section
      className={`v2-bill-card p-5 ${advice.overdueCount > 0 || (advice.shortfall ?? 0) > 0 ? "critical" : advice.dueSoonCount > 0 ? "warning" : ""}`}
      aria-label="Upcoming bills"
      role={advice.overdueCount > 0 ? "alert" : "region"}
    >
      <FxWarning status={advice.fxStatus} />
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-500/25 bg-violet-500/10 text-violet-300">
          <CalendarClock className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="life-eyebrow">Commitments</p>
          <h2 className="mt-1 font-semibold">
            {advice.overdueCount > 0
              ? "Overdue bills need attention"
              : "Bills coming up"}
          </h2>
        </div>
        <Link
          to="/$module"
          params={{ module: "subscriptions" }}
          className="inline-flex items-center gap-1 text-sm font-medium text-violet-300"
        >
          Manage <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-violet-500/15 pt-4">
        <div>
          <p className="text-xs text-zinc-500">
            Next unpaid · {advice.next.nextDue}
          </p>
          <p className="mt-1 text-sm font-medium">{advice.next.name}</p>
        </div>
        <p className="font-mono text-lg font-semibold tabular-nums">
          {estimateLabel(advice.next.amount)}
        </p>
      </div>
      {advice.dueSoonCount > 0 && (
        <div className="mt-3 space-y-2 rounded-xl bg-black/20 p-3">
          <p className="text-sm text-zinc-400">
            {estimateLabel(advice.dueSoonTotal)} to set aside through{" "}
            {advice.through}
            {advice.overdueCount > 0
              ? `, including ${advice.overdueCount} overdue payment(s)`
              : ""}
            .
          </p>
          <p
            className={`text-sm ${advice.shortfall && advice.shortfall > 0 ? "text-red-400" : "text-zinc-300"}`}
          >
            {advice.shortfall === null
              ? "Update your MNT spending balance to check whether leftover money covers these bills."
              : advice.shortfall > 0
                ? `Your bills are due soon. Leftover money won’t cover them — short by ${formatMNT(advice.shortfall)}.`
                : `${formatMNT(advice.safeToSpend ?? 0)} safe to spend after setting aside bill money.`}
          </p>
        </div>
      )}
      <p className="mt-3 text-xs text-zinc-500">
        Estimates based on unpaid bills. Mark bills paid after payment so they
        are no longer reserved.
      </p>
    </section>
  );
}
