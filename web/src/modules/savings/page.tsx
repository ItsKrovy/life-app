"use client";

import { SavingsReminders } from "@/modules/spend/components/SavingsReminders";
import { BalanceCard } from "@/modules/savings/components/dashboard/balance-card";
import { ImportantCard } from "@/modules/savings/components/dashboard/important-card";
import { InterestCards } from "@/modules/savings/components/dashboard/interest-cards";
import { ProjectionChart } from "@/modules/savings/components/chart/projection-chart";
import { ForeseePanel } from "@/modules/savings/components/foresee/foresee-panel";
import { ControlPanel } from "@/modules/savings/components/controls/control-panel";
import { Playground } from "@/modules/savings/components/controls/playground";
import { MyFiles } from "@/modules/savings/components/files/my-files";
import { usePlannerState } from "@/modules/savings/hooks/use-planner-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ModulePageProps } from "@/modules/types";

export function SavingsPage({}: ModulePageProps) {
  const state = usePlannerState();

  if (!state.hydrated) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
        <div className="h-10 w-10 animate-pulse rounded-2xl border border-emerald-500/30 bg-emerald-500/20" />
        <p className="text-sm text-zinc-500">Loading your planner…</p>
      </div>
    );
  }

  const cloud =
    state.storageInfo.status === "synced" ||
    state.storageInfo.status === "syncing";
  const conflict = state.storageInfo.status === "conflict";

  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <div>
          <p className="life-eyebrow">Long-term plan</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Savings
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Small contributions. A future with more possibilities.
          </p>
        </div>
      </header>
      <div className="spend-module"><SavingsReminders /></div>
      <BalanceCard
        balance={state.settings.balance}
        projection={state.baseProjection}
        annualRate={state.settings.annualRate}
        monthlyRate={state.settings.monthlyRate}
        effectiveAnnualRate={state.settings.effectiveAnnualRate}
        birthday={state.settings.birthday}
        targetAge={state.settings.targetRetirementAge}
        timeZone={state.settings.interestAccrualRules.timezone}
        monthlyContribution={state.settings.monthlyContribution}
        productName={state.settings.productName}
        accrual={state.interestAccrual}
      />

      <ImportantCard accountNumber={state.settings.accountNumber} />

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="flex w-full justify-start overflow-x-auto sm:w-auto">
          <TabsTrigger value="overview" className="flex-1 sm:flex-none">
            Overview
          </TabsTrigger>
          <TabsTrigger value="foresee" className="flex-1 sm:flex-none">
            Forecast
          </TabsTrigger>
          <TabsTrigger value="controls" className="flex-1 sm:flex-none">
            Setup
          </TabsTrigger>
          <TabsTrigger value="play">Playground</TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          <InterestCards
            projection={state.baseProjection}
            annualRate={state.settings.annualRate}
            monthlyRate={state.settings.monthlyRate}
            effectiveAnnualRate={state.settings.effectiveAnnualRate}
            taxRate={state.settings.taxRate}
            totalInterestEarned={state.settings.totalInterestEarned}
            accrual={state.interestAccrual}
          />
          <ProjectionChart
            base={state.baseProjection}
            foresee={state.foreseeProjection}
            hasForesee={state.hasForesee}
            withInflation={state.settings.withInflation}
            onInflationChange={(v) => state.update("withInflation", v)}
            birthday={state.settings.birthday}
          />
        </TabsContent>
        <TabsContent value="foresee">
          <ForeseePanel state={state} />
        </TabsContent>
        <TabsContent value="controls">
          <ControlPanel state={state} />
        </TabsContent>
        <TabsContent value="play">
          <Playground state={state} />
        </TabsContent>
        <TabsContent value="files">
          <MyFiles state={state} />
        </TabsContent>
      </Tabs>

      <p className="pb-6 text-center text-[11px] text-zinc-600">
        {state.settings.monthlyRate > 0
          ? `${state.settings.productName} · ${state.settings.termMonths}-month term · ${state.settings.monthlyRate}% / mo compound`
          : state.settings.termMonths > 0
            ? `${state.settings.productName} · ${state.settings.termMonths}-month term · interest at maturity`
            : "Daily compound · monthly credit"}{" "}
        after {state.settings.taxRate}% interest tax ·{" "}
        {conflict
          ? "waiting for you to choose this device or the cloud"
          : cloud
            ? "saved to your cloud account"
            : state.storageInfo.status === "cached"
              ? "saved on this device · checking cloud for updates"
              : "saved on this device · waiting for cloud connection"}
      </p>
    </div>
  );
}
