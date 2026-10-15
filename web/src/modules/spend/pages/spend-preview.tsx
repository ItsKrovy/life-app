import { useSyncExternalStore } from "react";
import { SalaryEstimateCard } from "@/modules/finance/salary-estimate";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { SpendPreview } from "../components/SpendPreview";
import { useBudget, useExpenses, useRevenue, useSettings } from "../hooks/useFinance";
import { survivalWithBillHold } from "../lib/bill-hold";
import { DEFAULT_PAYDAY } from "../types";

export function SpendPreviewPage() {
  const { data: expenses = [] } = useExpenses();
  const { data: budget } = useBudget();
  const { data: revenueConfig } = useRevenue();
  const { data: settings } = useSettings();
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data: subscriptions } = useEstimates(rawSubscriptions);
  const now = new Date();
  const revenue = revenueConfig ?? { payday: DEFAULT_PAYDAY, entries: [] };
  const survival = survivalWithBillHold(revenue, expenses, now, subscriptions);
  const dailyLimit = survival.status === "active"
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Spending planner</p>
          <h1>Playground</h1>
          <p className="v2-page-description">Explore spending plans and estimate your take-home salary.</p>
        </div>
      </header>
      <SpendPreview
        expenses={expenses}
        revenue={revenue}
        dailyLimit={dailyLimit}
        subscriptions={subscriptions}
        currency={settings?.currency ?? "MNT"}
        now={now}
      />
      <SalaryEstimateCard />
    </div>
  );
}
