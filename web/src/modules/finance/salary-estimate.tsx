import { useId, useState, useSyncExternalStore } from "react";
import { CircleDollarSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { estimateSalary, formatSalaryMnt, formatSalaryUsd } from "./lib/salary";
import { financeStore } from "./lib/store";
import { useSalaryRate } from "./lib/use-salary-rate";

export function SalaryEstimateCard() {
  const id = useId();
  const saved = useSyncExternalStore(financeStore.subscribe, financeStore.get, financeStore.getServer);
  const storage = useSyncExternalStore(financeStore.subscribeStorage, financeStore.getStorage, financeStore.getServerStorage);
  const [draft, setDraft] = useState<string | null>(null);
  const earnings = draft ?? (saved.youtubeEarningsUsd === null ? "" : String(saved.youtubeEarningsUsd));
  const { incomeRate, label: rateLabel } = useSalaryRate();
  const gross = Number(earnings);
  const valid = earnings.trim() !== "" && Number.isFinite(gross) && gross >= 0;
  const amount = earnings.trim() === "" ? null : gross;
  const loadingSaved = storage.status === "boot" || storage.status === "loading";
  const canSave = (valid || amount === null) && amount !== saved.youtubeEarningsUsd
    && !loadingSaved && storage.status !== "conflict";
  const { taxUsd, netUsd, netMnt } = estimateSalary(gross, incomeRate);

  return (
    <section className="life-surface p-6 space-y-4" aria-labelledby={`${id}-title`}>
      <div className="flex items-center gap-3">
        <CircleDollarSign size={22} aria-hidden="true" />
        <h2 id={`${id}-title`} className="text-lg font-semibold">Salary estimate</h2>
      </div>
      <p className="text-sm text-[var(--muted-foreground)]">Your YouTube earnings, after an estimated 15% tax and $10 transfer deduction.</p>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        financeStore.set((previous) => ({ ...previous, youtubeEarningsUsd: amount, updatedAt: new Date().toISOString() }));
        setDraft(null);
      }}>
        <label htmlFor={`${id}-earnings`} className="grid gap-2 text-sm">
          YouTube earnings (USD)
          <input id={`${id}-earnings`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 935" value={earnings} onChange={(event) => setDraft(event.target.value)} className="w-full rounded-lg border border-[var(--border)] bg-background px-3 py-2 text-foreground" />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canSave}>{amount === null && saved.youtubeEarningsUsd !== null ? "Clear saved amount" : "Save amount"}</Button>
          <p className="text-xs text-[var(--muted-foreground)]" role="status">
            {loadingSaved ? "Loading saved amount…"
              : storage.status === "conflict" ? "Choose which saved copy to keep."
              : saved.updatedAt ? storage.status === "synced" ? "Amount synced"
                : storage.status === "syncing" ? "Syncing amount…"
                : storage.error ? "Saved on this device · cloud sync unavailable."
                : "Saved on this device · sync pending."
              : "Save your amount to use it again later."}
          </p>
        </div>
        <p className="text-xs text-[var(--muted-foreground)]">
          {incomeRate ? `Income exchange rate · ${rateLabel}` : rateLabel}
        </p>
      </form>
      <div aria-live="polite" aria-atomic="true" className="rounded-xl bg-[var(--card-elevated)] p-4">
        {valid ? <>
          <p className="text-sm text-[var(--muted-foreground)]">You will most likely get around</p>
          <p className="mt-1 text-xl font-semibold">{formatSalaryUsd(netUsd)}{netMnt !== null && ` · ${formatSalaryMnt(netMnt)}`}</p>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">{formatSalaryUsd(gross)} − {formatSalaryUsd(taxUsd)} tax − $10 transfer deduction</p>
          {!incomeRate && <p className="mt-2 text-sm">The MNT estimate will appear when the USD non-cash buy rate is available.</p>}
        </> : <p className="text-sm text-[var(--muted-foreground)]">Enter your earnings to see your estimated take-home amount.</p>}
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">YouTube → AdSense: around the 10th–13th · AdSense sends: around the 21st–22nd · Available after your bank reviews it. Final amount depends on the bank’s exchange rate and deductions.</p>
    </section>
  );
}
