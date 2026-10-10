import { useId, useState, useSyncExternalStore } from "react";
import { fxStatus } from "@/lib/fx/service";
import { CircleDollarSign } from "lucide-react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";

export function SalaryEstimateCard() {
  const id = useId();
  const [earnings, setEarnings] = useState("");
  const rawData = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data, isLoading } = useEstimates(rawData);
  const exchangeRate = data.fxStatus?.incomeRate;
  const gross = Number(earnings);
  const rate = Number(exchangeRate?.rate);
  const valid = earnings.trim() !== "" && Number.isFinite(gross) && gross >= 0;
  const validRate = exchangeRate?.rateType === "non_cash_buy" && exchangeRate.baseCurrency === "USD" && exchangeRate.quoteCurrency === "MNT" && Number.isFinite(rate) && rate > 0;
  const stale = exchangeRate ? fxStatus([exchangeRate], ["USD"]).isStale : true;
  const net = Math.max(0, Math.round((gross * 0.85 - 10) * 100) / 100);
  const usd = (amount: number) => `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <section className="life-surface p-6 space-y-4" aria-labelledby={`${id}-title`}>
      <div className="flex items-center gap-3">
        <CircleDollarSign size={22} aria-hidden="true" />
        <h2 id={`${id}-title`} className="text-lg font-semibold">Salary estimate</h2>
      </div>
      <p className="text-sm text-[var(--muted)]">Your YouTube earnings, after an estimated 15% tax and $10 transfer deduction.</p>
      <div className="grid gap-4">
        <label htmlFor={`${id}-earnings`} className="grid gap-2 text-sm">
          YouTube earnings (USD)
          <input id={`${id}-earnings`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 935" value={earnings} onChange={(event) => setEarnings(event.target.value)} className="w-full rounded-lg border border-[var(--border)] bg-background px-3 py-2 text-foreground" />
        </label>
        <p className="text-xs text-[var(--muted)]">
          {validRate
            ? `Income exchange rate · Golomt non-cash buy · $1 = ₮${rate.toLocaleString("en-US")} · ${exchangeRate?.rateDate}${stale ? " · Last saved rate (stale)" : ""}`
            : isLoading ? "Loading the income exchange rate…" : "USD non-cash buy rate unavailable."}
        </p>
      </div>
      <div aria-live="polite" aria-atomic="true" className="rounded-xl bg-[var(--card-elevated)] p-4">
        {valid ? <>
          <p className="text-sm text-[var(--muted)]">You will most likely get around</p>
          <p className="mt-1 text-xl font-semibold">{usd(net)}{validRate && ` · ₮${Math.round(net * rate).toLocaleString("en-US")}`}</p>
          <p className="mt-2 text-sm text-[var(--muted)]">{usd(gross)} − {usd(gross * 0.15)} tax − $10 transfer deduction</p>
          {!validRate && <p className="mt-2 text-sm">The MNT estimate will appear when the USD non-cash buy rate is available.</p>}
        </> : <p className="text-sm text-[var(--muted)]">Enter your earnings to see your estimated take-home amount.</p>}
      </div>
      <p className="text-xs text-[var(--muted)]">YouTube → AdSense: around the 10th–13th · AdSense sends: around the 21st–22nd · Available after your bank reviews it. Final amount depends on the bank’s exchange rate and deductions.</p>
    </section>
  );
}
