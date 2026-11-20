import { Link } from "@tanstack/react-router";
import { useState } from "react";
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
import { DataLoading } from "@/components/ui/data-loading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoalAccounts } from "./components/goal-accounts";
import { MonthlySavingsPlan } from "./components/monthly-plan";
import { setPlannerSettings } from "./lib/planner-store";

export function SavingsPage({ segments }: ModulePageProps) {
  const state = usePlannerState();
  const view =
    segments[0] === "retirement"
      ? "retirement"
      : segments[0] === "plan"
        ? "plan"
        : "accounts";

  if (!state.hydrated) {
    return <DataLoading label="Loading your planner…" layout="dashboard" />;
  }

  const cloud = state.storageInfo.status === "synced";
  const conflict = state.storageInfo.status === "conflict";

  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Savings
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Track what you’re saving for and plan how to split each payday.
          </p>
        </div>
      </header>
      <nav
        aria-label="Savings"
        className="flex flex-wrap gap-1 rounded-xl bg-muted p-1"
      >
        <Button
          asChild
          size="sm"
          variant={view === "accounts" ? "secondary" : "ghost"}
        >
          <Link
            to="/$module"
            params={{ module: "savings" }}
            aria-current={view === "accounts" ? "page" : undefined}
          >
            Accounts
          </Link>
        </Button>
        <Button
          asChild
          size="sm"
          variant={view === "plan" ? "secondary" : "ghost"}
        >
          <Link
            to="/$module/$"
            params={{ module: "savings", _splat: "plan" }}
            aria-current={view === "plan" ? "page" : undefined}
          >
            Monthly plan
          </Link>
        </Button>
        <Button
          asChild
          size="sm"
          variant={view === "retirement" ? "secondary" : "ghost"}
        >
          <Link
            to="/$module/$"
            params={{ module: "savings", _splat: "retirement" }}
            aria-current={view === "retirement" ? "page" : undefined}
          >
            Retirement planner
          </Link>
        </Button>
      </nav>
      <div className="spend-module">
        <SavingsReminders />
      </div>
      {view === "accounts" && <GoalAccounts state={state} />}
      {view === "plan" && <MonthlySavingsPlan state={state} />}
      {view === "retirement" && <RetirementPlanner state={state} />}
      <p
        role="status"
        className="pb-6 text-center text-xs text-muted-foreground"
      >
        {conflict
          ? "Waiting for you to choose this device or the cloud"
          : state.storageInfo.status === "syncing"
            ? "Saving changes to cloud…"
            : cloud
              ? "Saved to your cloud account"
              : state.storageInfo.status === "cached"
                ? "Saved on this device · checking cloud for updates"
                : "Saved on this device · waiting for cloud connection"}
      </p>
    </div>
  );
}

function RetirementPlanner({
  state,
}: {
  state: ReturnType<typeof usePlannerState>;
}) {
  const [tab, setTab] = useState("overview");

  return (
    <>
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

      <Tabs value={tab} onValueChange={setTab} className="relative w-full">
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
        {/* Keep the chart measurable for image and PDF exports in Files. */}
        <TabsContent
          value="overview"
          forceMount={tab === "files" ? true : undefined}
          inert={tab !== "overview"}
          aria-hidden={tab !== "overview"}
          className="space-y-4 data-[state=inactive]:pointer-events-none data-[state=inactive]:absolute data-[state=inactive]:inset-x-0 data-[state=inactive]:top-0 data-[state=inactive]:opacity-0"
        >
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
            forExport={tab === "files"}
          />
        </TabsContent>
        <TabsContent value="foresee">
          <ForeseePanel state={state} />
        </TabsContent>
        <TabsContent value="controls">
          <RetirementNameEditor name={state.settings.goals.retirementName} />
          <ControlPanel state={state} />
        </TabsContent>
        <TabsContent value="play">
          <Playground state={state} />
        </TabsContent>
        <TabsContent value="files">
          <MyFiles state={state} />
        </TabsContent>
      </Tabs>

      <p className="pb-6 text-center text-[11px] text-muted-foreground">
        {state.settings.monthlyRate > 0
          ? `${state.settings.productName} · ${state.settings.termMonths}-month term · ${state.settings.monthlyRate}% / mo compound`
          : state.settings.termMonths > 0
            ? `${state.settings.productName} · ${state.settings.termMonths}-month term · interest at maturity`
            : "Daily compound · monthly credit"}{" "}
        after {state.settings.taxRate}% interest tax
      </p>
    </>
  );
}

function RetirementNameEditor({ name }: { name: string }) {
  const [draft, setDraft] = useState<string>();
  const nextName = draft?.trim();
  return (
    <form
      className="mb-4 max-w-sm space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!nextName || nextName === name) return;
        setPlannerSettings((previous) => ({
          ...previous,
          goals: { ...previous.goals, retirementName: nextName },
        }));
        setDraft(undefined);
      }}
    >
      <Label htmlFor="retirement-account-name">Savings account name</Label>
      <div className="flex gap-2">
        <Input
          id="retirement-account-name"
          value={draft ?? name}
          maxLength={80}
          required
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={!nextName || nextName === name}
        >
          Save name
        </Button>
      </div>
    </form>
  );
}
