import { ArrowDown, ArrowUp } from "lucide-react";
import { formatMNT } from "@/lib/format";
import type { FxDailyChange } from "@/lib/fx/types";
import type { Bill } from "./lib/types";

export function BillRateChange({ bill, change }: { bill: Bill; change?: FxDailyChange }) {
  if (!change || !bill.conversion || bill.currency === "MNT" || bill.amount <= 0) return null;
  const cheaper = change.direction === "down";
  const currentRate = Number(bill.conversion.exchangeRate);
  const previousRate = currentRate + (cheaper ? change.amount : -change.amount);
  const before = Math.round(bill.amount * previousRate * 100) / 100;
  const after = bill.conversion.convertedAmount;
  if (!Number.isFinite(before) || previousRate <= 0 || !Number.isFinite(after)) return null;
  const difference = Math.abs(after - before);
  const Icon = cheaper ? ArrowDown : ArrowUp;
  return (
    <div className="mt-2 text-xs tabular-nums">
      <p className="text-zinc-400">Before (yesterday): ≈ {formatMNT(before)}</p>
      <p className="mt-1 text-zinc-300">After (today): ≈ {formatMNT(after)}</p>
      <p className={`mt-1 flex items-center justify-end gap-1 ${cheaper ? "text-emerald-300" : "text-red-300"}`}>
        <Icon aria-hidden="true" className="h-3.5 w-3.5" />
        {formatMNT(difference)} {cheaper ? "less · Good for you" : "more · Bad for you"}
      </p>
    </div>
  );
}
