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
        <h2 id={`${id}-title`} className="text-lg font-semibold">Цалингийн тооцоо</h2>
      </div>
      <p className="text-sm text-[var(--muted-foreground)]">YouTube-ийн орлогоос 15% татвар, 10 ам.долларын шилжүүлгийн суутгал хасаж тооцно.</p>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (!canSave) return;
        financeStore.set((previous) => ({ ...previous, youtubeEarningsUsd: amount, updatedAt: new Date().toISOString() }));
        setDraft(null);
      }}>
        <label htmlFor={`${id}-earnings`} className="grid gap-2 text-sm">
          YouTube-ийн орлого (USD)
          <input id={`${id}-earnings`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="Жишээ: 935" value={earnings} onChange={(event) => setDraft(event.target.value)} className="w-full rounded-lg border border-[var(--border)] bg-background px-3 py-2 text-foreground" />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canSave}>{amount === null && saved.youtubeEarningsUsd !== null ? "Хадгалсан дүнг арилгах" : "Дүн хадгалах"}</Button>
          <p className="text-xs text-[var(--muted-foreground)]" role="status">
            {loadingSaved ? "Хадгалсан дүнг ачаалж байна…"
              : storage.status === "conflict" ? "Хадгалах хувилбараа сонгоно уу."
              : saved.updatedAt ? storage.status === "synced" ? "Дүнг синк хийлээ"
                : storage.status === "syncing" ? "Дүнг синк хийж байна…"
                : storage.error ? "Энэ төхөөрөмжид хадгаллаа. Үүлэн синк амжилтгүй боллоо."
                : "Энэ төхөөрөмжид хадгаллаа. Синк хүлээгдэж байна."
              : "Дараа ашиглахын тулд дүнгээ хадгална уу."}
          </p>
        </div>
        <p className="text-xs text-[var(--muted-foreground)]">
          {incomeRate ? `Орлогын ханш · ${rateLabel}` : rateLabel}
        </p>
      </form>
      <div aria-live="polite" aria-atomic="true" className="rounded-xl bg-[var(--card-elevated)] p-4">
        {valid ? <>
          <p className="text-sm text-[var(--muted-foreground)]">Гарт олгох тооцоолсон дүн</p>
          <p className="mt-1 text-xl font-semibold">{formatSalaryUsd(netUsd)}{netMnt !== null && ` · ${formatSalaryMnt(netMnt)}`}</p>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">{formatSalaryUsd(gross)} − {formatSalaryUsd(taxUsd)} татвар − 10 ам.долларын шилжүүлгийн суутгал</p>
          {!incomeRate && <p className="mt-2 text-sm">Банкны ам.доллар авах бэлэн бус ханш гармагц төгрөгөөр тооцно.</p>}
        </> : <p className="text-sm text-[var(--muted-foreground)]">Гарт олгох дүнг тооцохын тулд орлогоо оруулна уу.</p>}
      </div>
      <p className="text-xs text-[var(--muted-foreground)]">YouTube сарын 10–13-ны орчимд орлогыг AdSense-д шилжүүлнэ. AdSense сарын 21–22-ны орчимд илгээнэ. Банк шалгасны дараа мөнгө орно. Эцсийн дүн банкны ханш, суутгалаас хамаарна.</p>
    </section>
  );
}
