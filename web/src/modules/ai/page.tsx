import { Link } from "@tanstack/react-router";
import { ArrowUpRight, PiggyBank, Wallet } from "lucide-react";
import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
import { Button } from "@/components/ui/button";
import { MonthlySavingsPlan } from "@/modules/savings/components/monthly-plan";
import { PlannerSyncStatus } from "@/modules/savings/components/planner-sync-status";
import { usePlannerState } from "@/modules/savings/hooks/use-planner-state";
import type { ModulePageProps } from "@/modules/types";
import { EmailOverview } from "./email-overview";
import { LatestOverview } from "./latest-overview";

const tabs = [
  { segment: "savings", label: "Savings", icon: PiggyBank },
  { segment: "finance-overview", label: "Finance Overview", icon: Wallet },
];

export function AiPage({ segments }: ModulePageProps) {
  const finance = segments[0] === "finance-overview";
  const selected = finance ? "finance-overview" : "savings";
  return (
    <div className="space-y-5">
      <header className="life-page-header">
        <h1 className="text-3xl font-semibold tracking-tight">AI</h1>
      </header>
      <nav className="finance-navigation" aria-label="AI">
        {tabs.map(({ segment, label, icon: Icon }) => {
          const active = segment === selected;
          return (
            <Link key={segment} to="/$module/$" params={{ module: "ai", _splat: segment }}
              className={`finance-navigation-link${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
              <Icon size={16} aria-hidden="true" />{label}
            </Link>
          );
        })}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{finance ? "Finance Overview" : "Savings recommendations"}</h2>
        <Button asChild variant="outline">
          <Link to="/$module" params={{ module: finance ? "finance" : "savings" }}>
            {finance ? "Open Finance" : "Open Savings"}<ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
      {finance ? (
        <div className="space-y-4">
          <EmailOverview />
          <LatestOverview />
        </div>
      ) : (
        <ModuleDataBoundary module="savings">
          <SavingsRecommendations />
        </ModuleDataBoundary>
      )}
    </div>
  );
}

function SavingsRecommendations() {
  const state = usePlannerState();
  return (
    <>
      <MonthlySavingsPlan state={state} />
      <PlannerSyncStatus status={state.storageInfo.status} />
    </>
  );
}
