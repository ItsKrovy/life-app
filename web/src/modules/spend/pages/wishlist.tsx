import { useSyncExternalStore } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { SteamWishlist } from "../components/SteamWishlist";
import { WishManager } from "../components/WishManager";
import { useBudget, useExpenses, useLoans, useRevenue, useSettings, useWishes } from "../hooks/useFinance";
import { survivalWithBillHold } from "../lib/bill-hold";
import { activeLoans } from "../lib/loans";
import { confidentSpendBuffer, spendingPlanDaily } from "../lib/stats";
import { DEFAULT_CURRENCY, DEFAULT_PAYDAY } from "../types";

function WishlistGoals() {
  const { data: budget } = useBudget();
  const { data: settings } = useSettings();
  const { data: revenue } = useRevenue();
  const { data: expenses = [] } = useExpenses();
  const { data: loans = [] } = useLoans();
  const { data: wishes = [] } = useWishes();
  const raw = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer);
  const { data: subscriptions } = useEstimates(raw);
  const survival = survivalWithBillHold(revenue ?? { payday: DEFAULT_PAYDAY, entries: [] }, expenses, new Date(), subscriptions);
  const daily = survival.status === "active" ? Math.max(0, survival.dailySurvival) : Math.max(0, budget?.dailyLimit ?? 0);
  const buffer = survival.awaitingBalance ? null : confidentSpendBuffer(survival, expenses, spendingPlanDaily(survival, daily));
  return <section className="card">
    <WishManager
      wishes={wishes}
      currency={settings?.currency ?? DEFAULT_CURRENCY}
      paused={activeLoans(loans).length > 0}
      leftover={buffer?.amount}
      dailyPlan={buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : (daily || undefined)}
    />
  </section>;
}

export function WishlistPage() {
  return (
    <div className="page">
      <header className="page-header"><h1>Wishlist</h1></header>
      <Tabs defaultValue="steam">
        <TabsList aria-label="Wishlist">
          <TabsTrigger value="steam">Steam</TabsTrigger>
          <TabsTrigger value="goals">Savings goals</TabsTrigger>
        </TabsList>
        <TabsContent value="steam"><SteamWishlist /></TabsContent>
        <TabsContent value="goals"><WishlistGoals /></TabsContent>
      </Tabs>
    </div>
  );
}
