import { ModuleDataBoundary } from "@/components/shell/module-data-boundary";
import { Link, Navigate } from "@tanstack/react-router";
import {
  ChartSpline,
  History,
  Gift,
  Calculator,
  CircleDollarSign,
  LayoutDashboard,
  List,
  Settings,
  Trophy,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ModulePageProps } from "@/modules/types";
import { AnalyticsPage } from "@/modules/spend/pages/analytics";
import { BetPausePage } from "@/modules/spend/pages/pause";
import { DashboardPage } from "@/modules/spend/pages/dashboard";
import { ExpensesPage } from "@/modules/spend/pages/expenses";
import { LogsPage } from "@/modules/spend/pages/logs";
import { SalaryLogsPage } from "@/modules/spend/pages/salary-logs";
import { SettingsPage } from "@/modules/spend/pages/settings";
import { SummaryPage } from "@/modules/spend/pages/summary";
import { SpendPreviewPage } from "@/modules/spend/pages/spend-preview";
import { WishlistPage } from "@/modules/spend/pages/wishlist";
import "@/modules/spend/spend.css";

const subnav = [
  { href: "/spend", label: "Өнөөдөр", icon: LayoutDashboard, match: "" },
  { href: "/spend/transactions", label: "Гүйлгээ", icon: List, match: "transactions" },
  { href: "/spend/analytics", label: "Тайлан", icon: ChartSpline, match: "analytics" },
  { href: "/spend/wishlist", label: "Авах жагсаалт", icon: Gift, match: "wishlist" },
  { href: "/spend/what-if", label: "Тоглоомын талбай", icon: Calculator, match: "what-if" },
  {
    href: "/spend/summary",
    label: "Хураангуй",
    icon: Trophy,
    match: "summary",
  },
  {
    href: "/spend/salary-logs",
    label: "Цалингийн бүртгэл",
    icon: CircleDollarSign,
    match: "salary-logs",
  },
  {
    href: "/spend/logs",
    label: "Бүртгэл",
    icon: History,
    match: "logs",
  },
  {
    href: "/spend/settings",
    label: "Тохиргоо",
    icon: Settings,
    match: "settings",
  },
] as const;

export function SpendPage({ segments }: ModulePageProps) {
  const sub = segments[0] ?? "";
  if (sub === "betting") return <Navigate to="/$module" params={{ module: "spend" }} replace />;
  if (sub === "pause") return <BetPausePage />;

  return (
    <div className="spend-module rounded-2xl">
      <nav className="v2-subnav" aria-label="Зарлага">
        {subnav.map((item) => {
          const active = item.match === sub || (sub === "expenses" && item.match === "transactions");
          const Icon = item.icon;
          const className = cn("v2-subnav-link", active ? "active" : "");
          if (item.match === "") {
            return (
              <Link
                key={item.href}
                to="/$module"
                params={{ module: "spend" }}
                activeOptions={{ exact: true }}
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
      <ModuleDataBoundary module="spend" segment={sub}>
      {sub === "transactions" || sub === "expenses" ? (
        <ExpensesPage />
      ) : sub === "wishlist" ? (
        <WishlistPage />
      ) : sub === "what-if" ? (
        <SpendPreviewPage />
      ) : sub === "analytics" ? (
        <AnalyticsPage />
      ) : sub === "summary" ? (
        <SummaryPage />
      ) : sub === "salary-logs" ? (
        <SalaryLogsPage />
      ) : sub === "logs" ? (
        <LogsPage />
      ) : sub === "settings" ? (
        <SettingsPage />
      ) : (
        <DashboardPage />
      )}
      </ModuleDataBoundary>
    </div>
  );
}
