import { useSyncExternalStore } from "react";
import { SalaryEstimateCard } from "@/modules/finance/salary-estimate";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { SpendPreview } from "../components/SpendPreview";
import { BalanceCalendar } from "../components/BalanceCalendar";
import { BetTracker } from "../components/BetTracker";
import { useAppData } from "../hooks/useFinance";
import { survivalWithBillHold } from "../lib/bill-hold";

export function SpendPreviewPage() {
  const { data } = useAppData();
  const { expenses, budget, revenue, settings, bankTransactions } = data;
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const { data: subscriptions } = useEstimates(rawSubscriptions);
  const now = new Date();
  const survival = survivalWithBillHold(data, now, subscriptions);
  const dailyLimit = survival.status === "active"
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Зардлын төлөвлөх систем</p>
          <h1>Тоглоомын талбай</h1>
          <p className="v2-page-description">Зардлын төлөвлөгөөг судалж, өдөр тутмын тэнцлийг хянаж, гэртээ авчрах цалингаа тооцоол.</p>
        </div>
      </header>
      <BetTracker overview />
      <SpendPreview
        expenses={expenses}
        revenue={revenue}
        bankTransactions={bankTransactions}
        dailyLimit={dailyLimit}
        subscriptions={subscriptions}
        currency={settings?.currency ?? "MNT"}
        now={now}
      />
      <BalanceCalendar data={data} currency={settings.currency} now={now} />
      <SalaryEstimateCard />
    </div>
  );
}
