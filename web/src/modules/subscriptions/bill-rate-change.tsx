import { ArrowDown, ArrowUp } from "lucide-react";
import type { FxDailyChange } from "@/lib/fx/types";
import type { Bill } from "./lib/types";
import { billAmount } from "./lib/calc";
import { billOriginalAmount } from "./lib/discount";

const amountFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function BillRateChange({ bill, change }: { bill: Bill; change?: FxDailyChange }) {
  if (!change || !bill.conversion || bill.currency === "MNT" || bill.amount <= 0) return null;
  const cheaper = change.direction === "down";
  const currentRate = Number(bill.conversion.exchangeRate);
  const previousRate = currentRate + (cheaper ? change.amount : -change.amount);
  const before = Math.round(billOriginalAmount(bill) * previousRate * 100) / 100;
  const after = billAmount(bill);
  if (!Number.isFinite(before) || previousRate <= 0 || !Number.isFinite(after)) return null;
  const Icon = cheaper ? ArrowDown : ArrowUp;
  return (
    <p
      className="mt-1 flex items-center justify-end gap-1 whitespace-nowrap text-xs tabular-nums text-muted-foreground"
      aria-label={`Ойролцоогоор MNT зардал: ${amountFormat.format(before)} өчигдөр, ${amountFormat.format(after)} өнөөдөр, ${cheaper ? "буурсан" : "нэмэгдсэн"}`}
    >
      <span>{amountFormat.format(before)} → {amountFormat.format(after)}</span>
      <Icon aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${cheaper ? "text-emerald-300" : "text-red-300"}`} />
    </p>
  );
}
