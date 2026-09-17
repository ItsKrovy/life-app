import { Link } from "@tanstack/react-router";
import {
  History,
  LayoutDashboard,
  List,
  PieChart,
  Settings,
  Trophy,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ModulePageProps } from "@/modules/types";
import { AnalyticsPage } from "@/modules/spend/pages/analytics";
import { DashboardPage } from "@/modules/spend/pages/dashboard";
import { ExpensesPage } from "@/modules/spend/pages/expenses";
import { LogsPage } from "@/modules/spend/pages/logs";
import { SettingsPage } from "@/modules/spend/pages/settings";
import { SummaryPage } from "@/modules/spend/pages/summary";
import "@/modules/spend/spend.css";

const subnav = [
  { href: "/spend", label: "Today", icon: LayoutDashboard, match: "" },
  { href: "/spend/expenses", label: "Expenses", icon: List, match: "expenses" },
  {
    href: "/spend/analytics",
    label: "Analytics",
    icon: PieChart,
    match: "analytics",
  },
  {
    href: "/spend/summary",
    label: "Summary",
    icon: Trophy,
    match: "summary",
  },
  {
    href: "/spend/logs",
    label: "Logs",
    icon: History,
    match: "logs",
  },
  {
    href: "/spend/settings",
    label: "Settings",
    icon: Settings,
    match: "settings",
  },
] as const;

export function SpendPage({ segments }: ModulePageProps) {
  const sub = segments[0] ?? "";

  return (
    <div className="spend-module rounded-2xl">
      <nav className="mb-4 flex flex-wrap gap-1.5">
        {subnav.map((item) => {
          const active = item.match === sub;
          const Icon = item.icon;
          const className = cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
            active
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200"
          );
          if (item.match === "") {
            return (
              <Link
                key={item.href}
                to="/$module"
                params={{ module: "spend" }}
                className={className}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          }
          return (
            <Link
              key={item.href}
              to="/$module/$"
              params={{ module: "spend", _splat: item.match }}
              className={className}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      {sub === "expenses" ? (
        <ExpensesPage />
      ) : sub === "analytics" ? (
        <AnalyticsPage />
      ) : sub === "summary" ? (
        <SummaryPage />
      ) : sub === "logs" ? (
        <LogsPage />
      ) : sub === "settings" ? (
        <SettingsPage />
      ) : (
        <DashboardPage />
      )}
    </div>
  );
}
