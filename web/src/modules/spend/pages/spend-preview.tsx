import { useSyncExternalStore } from "react";
import { SalaryEstimateCard } from "@/modules/finance/salary-estimate";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { SpendPreview } from "../components/SpendPreview";
import { BalanceCalendar } from "../components/BalanceCalendar";
import { useAppData } from "../hooks/useFinance";
import { survivalWithBillHold } from "../lib/bill-hold";
import { currentDailyLimit } from "../lib/revenue";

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
  const dailyLimit = currentDailyLimit(survival, budget?.dailyLimit, settings.currency);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Зардлын төлөвлөх систем</p>
          <h1>Тоглоомын талбай</h1>
          <p className="v2-page-description">Зардлын төлөвлөгөөг судалж, өдөр тутмын тэнцлийг хянаж, гэртээ авчрах цалингаа тооцоол.</p>
        </div>
      </header>
      <SpendPreview
        expenses={expenses}
        revenue={revenue}
        bankTransactions={bankTransactions}
        dailyBalances={data.dailyBalances}
        bankSwitch={data.bankSwitch}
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
