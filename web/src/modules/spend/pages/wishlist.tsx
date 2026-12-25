import { useEffect, useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { SteamWishlist } from "../components/SteamWishlist";
import { WishManager } from "../components/WishManager";
import { useAppData, useLoans, useWishes } from "../hooks/useFinance";
import { survivalWithBillHold } from "../lib/bill-hold";
import { activeLoans } from "../lib/loans";
import { afterPauseSavings, pendingPauseSavings } from "../lib/pause-savings";
import { currentDailyLimit } from "../lib/revenue";
import { billFundingWindow, confidentSpendBuffer, spendingPlanDaily } from "../lib/stats";
import { DEFAULT_CURRENCY } from "../types";

function useWishlistBudget(now = new Date()) {
  const { data } = useAppData();
  const { budget, settings, expenses } = data;
  const raw = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const { data: subscriptions } = useEstimates(raw);
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const survival = survivalWithBillHold(data, now, subscriptions);
  const daily = currentDailyLimit(survival, budget?.dailyLimit, currency);
  const buffer = survival.awaitingBalance ? null : confidentSpendBuffer(survival, expenses, spendingPlanDaily(survival, daily), now);
  return { buffer, currency, daily, subscriptions, survival, pauseSaving: pendingPauseSavings(data)?.amount ?? 0 };
}

function SteamWishlistTab() {
  const [now, setNow] = useState(() => new Date());
  const { buffer, currency, subscriptions, survival, pauseSaving } = useWishlistBudget(now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const cycle = survival.status === "active" && survival.cycleStart && survival.endDate
    ? { startDate: format(survival.cycleStart, "yyyy-MM-dd"), endDate: format(survival.endDate, "yyyy-MM-dd") }
    : null;
  const { spendableAfterBills } = billAdvice(
    subscriptions,
    buffer?.amount ?? null,
    format(now, "yyyy-MM-dd"),
    currency,
    buffer?.dailyPlan,
    billFundingWindow(survival, buffer, now),
    cycle,
  );
  const usdRate = subscriptions.fxStatus?.rates?.find((rate) => rate.baseCurrency === "USD");
  return <SteamWishlist leftoverMnt={afterPauseSavings(spendableAfterBills, pauseSaving)} usdRate={usdRate} now={now} />;
}

function WishlistGoals() {
  const { buffer, daily, currency, pauseSaving } = useWishlistBudget();
  const { data: loans = [] } = useLoans();
  const { data: wishes = [] } = useWishes();
  return <section className="card">
    <WishManager
      wishes={wishes}
      currency={currency}
      paused={activeLoans(loans).length > 0}
      leftover={afterPauseSavings(buffer?.amount ?? null, pauseSaving) ?? undefined}
      dailyPlan={buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : (daily || undefined)}
    />
  </section>;
}

export function WishlistPage() {
  return (
    <div className="page">
      <header className="page-header"><h1>Авах жагсаалт</h1></header>
      <Tabs defaultValue="steam">
        <TabsList aria-label="Авах жагсаалт">
          <TabsTrigger value="steam">Steam</TabsTrigger>
          <TabsTrigger value="goals">Хадгаламжийн зорилго</TabsTrigger>
        </TabsList>
        <TabsContent value="steam"><SteamWishlistTab /></TabsContent>
        <TabsContent value="goals"><WishlistGoals /></TabsContent>
      </Tabs>
    </div>
  );
}
