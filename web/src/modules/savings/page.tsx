import { Link, Navigate } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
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
import { EmergencyFund, GoalAccounts } from "./components/goal-accounts";
import { PlannerSyncStatus } from "./components/planner-sync-status";
import { emergencyFundAccount } from "./lib/goals";
import { setPlannerSettings } from "./lib/planner-store";

export function SavingsPage({ segments }: ModulePageProps) {
  const state = usePlannerState();
  const retirement = segments[0] === "retirement";
  const emergency = segments[0] === "emergency-fund";

  if (segments[0] === "plan") {
    return <Navigate to="/$module/$" params={{ module: "ai", _splat: "savings" }} replace />;
  }

  if (!state.hydrated) {
    return <DataLoading label="Зохицуулагчаа ачаалах…" layout="dashboard" />;
  }

  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            {retirement ? "Тэтгэврийн төлөвлөх" : emergency ? emergencyFundAccount(state.settings.goals).name : "Хадгаламж"}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(retirement || emergency) && (
            <Button asChild variant="outline">
              <Link to="/$module" params={{ module: "savings" }}>
                <ArrowLeft aria-hidden="true" />Хадгаламжийн дансанд буцах
              </Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to="/$module/$" params={{ module: "ai", _splat: "savings" }}>
              <Sparkles aria-hidden="true" />AI хэмнэлт
            </Link>
          </Button>
        </div>
      </header>
      {!emergency && (
        <div className="spend-module">
          <SavingsReminders />
        </div>
      )}
      {retirement && <RetirementPlanner state={state} />}
      {emergency && <EmergencyFund goals={state.settings.goals} />}
      {!retirement && !emergency && <GoalAccounts state={state} />}
      <PlannerSyncStatus status={state.storageInfo.status} />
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
            Тойм
          </TabsTrigger>
          <TabsTrigger value="foresee" className="flex-1 sm:flex-none">
            Урьдчилсан мэдээ
          </TabsTrigger>
          <TabsTrigger value="controls" className="flex-1 sm:flex-none">
            Тохиргоо
          </TabsTrigger>
          <TabsTrigger value="play">Тоглоомын талбай</TabsTrigger>
          <TabsTrigger value="files">Файл</TabsTrigger>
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
          ? `${state.settings.productName} · ${state.settings.termMonths}-сарын хадгаламж · сарын ${state.settings.monthlyRate}%-ийн нийлмэл хүү`
          : state.settings.termMonths > 0
            ? `${state.settings.productName} · ${state.settings.termMonths}-сарын хадгаламж · хугацаа дуусахад хүү олгоно`
            : "Өдөр бүр хүү бодож, сар бүр олгоно"}
        {" · "}{state.settings.taxRate}%-ийн хүүгийн татварыг хассан дүн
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
      <Label htmlFor="retirement-account-name">Хадгаламжийн дансны нэр</Label>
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
          Нэрээ хадгалах
        </Button>
      </div>
    </form>
  );
}
