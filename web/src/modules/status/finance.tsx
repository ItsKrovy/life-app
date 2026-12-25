import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, PiggyBank, ReceiptText, Wallet } from "lucide-react";
import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
import { formatMNT } from "@/lib/format";
import { formatMoney } from "@/modules/spend/lib/format";
import { totalOnDate, liveWindowExpenses } from "@/modules/spend/lib/stats";
import { currentDailyLimit } from "@/modules/spend/lib/revenue";
import { survivalWithBillHold } from "@/modules/spend/lib/bill-hold";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { spendStore } from "@/modules/spend/lib/store";
import { isTrackingEnabled } from "@/modules/spend/types";
import { getPlannerSnapshot, getServerPlannerSnapshot, subscribePlanner } from "@/modules/savings/lib/planner-store";
import { upcomingSchedules } from "@/modules/subscriptions/lib/calc";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";

function SpendSummary() {
  const data = useSyncExternalStore(spendStore.subscribe, spendStore.get, spendStore.getServer);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const update = () => { if (!document.hidden) setNow(new Date()); };
    update();
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", update); };
  }, []);
  const currency = data.settings.currency ?? "MNT";
  const raw = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const { data: subscriptions } = useEstimates(raw);
  const survival = now && survivalWithBillHold(data, now, subscriptions);
  const limit = survival && currentDailyLimit(survival, data.budget.dailyLimit, currency);
  const expenses = liveWindowExpenses(data.expenses, data.revenue, survival?.budgetReset, data.bankTransactions);
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{now ? formatMoney(totalOnDate(expenses, now), currency) : "—"}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Өнөөдрийн зарлага</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{isTrackingEnabled(data.settings)
      ? `Өнөөдрийн хязгаар · ${limit === null ? "—" : formatMoney(limit, currency)}` : "Зардлын хяналт тавих үйл ажиллагаа зогсоогдсон"}</p>
  </div>;
}

function SavingsSummary() {
  const settings = useSyncExternalStore(subscribePlanner, getPlannerSnapshot, getServerPlannerSnapshot);
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{formatMNT(settings.balance)}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Хадгаламжийн үлдэгдэл</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{settings.monthlyRate.toFixed(2)}Сарын хүүгийн % · {settings.termMonths} саруудад</p>
  </div>;
}

function BillsSummary() {
  const data = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const upcoming = upcomingSchedules(data);
  const next = upcoming[0];
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{upcoming.length}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Идэвхтэй төлбөр</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{next ? `Дараагийн ${next.frequency === "hourly" ? "нөхөлтийн тооцоо" : "төлбөр"} · ${next.name} · ${next.nextDue}` : "Идэвхтэй төлбөр байхгүй"}</p>
  </div>;
}

function FinanceCard({ module, title, children, icon }: { module: string; title: string; children: ReactNode; icon: ReactNode }) {
  return <section className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6">
    <Link to="/$module" params={{ module }} className="mb-5 flex items-center gap-2 font-semibold">
      {icon}<h3>{title}</h3><ArrowUpRight size={16} className="ml-auto" aria-hidden="true" />
    </Link>
    <ModuleDataBoundary module={module} compact>{children}</ModuleDataBoundary>
  </section>;
}

export function FinanceStatus() {
  return <section aria-labelledby="finance-status-heading" className="space-y-4">
    <h2 id="finance-status-heading" className="text-xl font-semibold">Санхүүгийн байдал</h2>
    <div className="grid gap-4 xl:grid-cols-3">
      <FinanceCard module="spend" title="Зарлага" icon={<Wallet size={19} aria-hidden="true" />}><SpendSummary /></FinanceCard>
      <FinanceCard module="savings" title="Хадгаламж" icon={<PiggyBank size={19} aria-hidden="true" />}><SavingsSummary /></FinanceCard>
      <FinanceCard module="subscriptions" title="Төлбөрүүд" icon={<ReceiptText size={19} aria-hidden="true" />}><BillsSummary /></FinanceCard>
    </div>
  </section>;
}
