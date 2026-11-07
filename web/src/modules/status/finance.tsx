import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, PiggyBank, ReceiptText, Wallet } from "lucide-react";
import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
import { formatMNT } from "@/lib/format";
import { formatMoney } from "@/modules/spend/lib/format";
import { totalOnDate } from "@/modules/spend/lib/stats";
import { spendStore } from "@/modules/spend/lib/store";
import { isTrackingEnabled } from "@/modules/spend/types";
import { getPlannerSnapshot, getServerPlannerSnapshot, subscribePlanner } from "@/modules/savings/lib/planner-store";
import { unpaidSchedules } from "@/modules/subscriptions/lib/calc";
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
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{now ? formatMoney(totalOnDate(data.expenses, now), currency) : "—"}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Spent today</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{isTrackingEnabled(data.settings)
      ? `Daily limit · ${formatMoney(data.budget.dailyLimit, currency)}` : "Spending tracking is off"}</p>
  </div>;
}

function SavingsSummary() {
  const settings = useSyncExternalStore(subscribePlanner, getPlannerSnapshot, getServerPlannerSnapshot);
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{formatMNT(settings.balance)}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Savings balance</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{settings.monthlyRate.toFixed(2)}% monthly interest · {settings.termMonths} months</p>
  </div>;
}

function BillsSummary() {
  const data = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const unpaid = unpaidSchedules(data);
  const next = unpaid[0];
  return <div className="space-y-3">
    <p className="text-3xl font-semibold tabular-nums">{unpaid.length}</p>
    <p className="text-sm text-[var(--muted-foreground)]">Active bill{unpaid.length === 1 ? "" : "s"}</p>
    <p className="border-t border-[var(--border)] pt-3 text-sm">{next ? `Next unpaid · ${next.name} · ${next.nextDue}` : "No active bills"}</p>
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
    <h2 id="finance-status-heading" className="text-xl font-semibold">Finance status</h2>
    <div className="grid gap-4 xl:grid-cols-3">
      <FinanceCard module="spend" title="Spending" icon={<Wallet size={19} aria-hidden="true" />}><SpendSummary /></FinanceCard>
      <FinanceCard module="savings" title="Savings" icon={<PiggyBank size={19} aria-hidden="true" />}><SavingsSummary /></FinanceCard>
      <FinanceCard module="subscriptions" title="Bills" icon={<ReceiptText size={19} aria-hidden="true" />}><BillsSummary /></FinanceCard>
    </div>
  </section>;
}
