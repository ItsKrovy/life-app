import { Link } from "@tanstack/react-router";
import { formatMNT } from "@/lib/format";
import type { BillAdvice } from "./lib/advice";

export function BillSpendCard({ advice }: { advice: BillAdvice }) {
  if (!advice.next) return null;
  return (
    <section
      className="rounded-2xl border border-violet-500/30 bg-violet-500/5 p-5 space-y-2"
      aria-label="Upcoming bills"
    >
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="font-semibold">Bills coming up</h2>
        <Link
          to="/$module"
          params={{ module: "subscriptions" }}
          className="text-sm text-violet-400"
        >
          Manage bills
        </Link>
      </div>
      <p className="text-sm">
        Next Bill: {advice.next.name} on {advice.next.nextDue} ·{" "}
        {formatMNT(advice.next.amount)}
      </p>
      {advice.dueSoonCount > 0 && (
        <>
          <p className="text-sm text-zinc-400">
            {formatMNT(advice.dueSoonTotal)} to set aside through{" "}
            {advice.through}
            {advice.overdueCount > 0
              ? `, including ${advice.overdueCount} overdue payment(s)`
              : ""}
            .
          </p>
          <p
            className={`text-sm ${advice.shortfall && advice.shortfall > 0 ? "text-amber-400" : "text-zinc-300"}`}
          >
            {advice.shortfall === null
              ? "Update your MNT spending balance to check whether leftover money covers these bills."
              : advice.shortfall > 0
                ? `Your bills are due soon. Leftover money won’t cover them — short by ${formatMNT(advice.shortfall)}.`
                : `${formatMNT(advice.safeToSpend ?? 0)} safe to spend after setting aside bill money.`}
          </p>
        </>
      )}
      <p className="text-xs text-zinc-500">
        Estimates based on unpaid bills. Mark bills paid after payment so they
        are no longer reserved.
      </p>
    </section>
  );
}
