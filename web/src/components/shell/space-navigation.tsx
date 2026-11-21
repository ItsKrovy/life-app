import { Link, useRouterState } from "@tanstack/react-router";
import { Home, Wallet, PiggyBank, ReceiptText, NotebookPen, Languages, Clapperboard, Timer, CloudSun, Gamepad2, Settings, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const spaceDestinations: { id: string; title: string; description: string; group: string; icon: LucideIcon }[] = [
  { id: "finance", title: "Spending", description: "Budget, transactions & insights", group: "Finance", icon: Wallet },
  { id: "savings", title: "Savings", description: "Build your future, one deposit at a time", group: "Finance", icon: PiggyBank },
  { id: "subscriptions", title: "Bills", description: "Subscriptions & upcoming payments", group: "Finance", icon: ReceiptText },
  { id: "notes", title: "Notes", description: "A little space for your thoughts", group: "Personal", icon: NotebookPen },
  { id: "korean", title: "Korean", description: "Practice & weekly progress", group: "Personal", icon: Languages },
  { id: "movies", title: "Watchlist", description: "Movies & shows worth your time", group: "Personal", icon: Clapperboard },
  { id: "fasting", title: "Fasting", description: "Find your daily rhythm", group: "Personal", icon: Timer },
  { id: "ai", title: "AI", description: "Savings recommendations and finance overviews", group: "Utilities", icon: Sparkles },
  { id: "status", title: "Utilities", description: "Weather & heater schedules", group: "Utilities", icon: CloudSun },
  { id: "gaming", title: "Gaming", description: "Rise of Kingdoms commanders, gear, and speedups", group: "Utilities", icon: Gamepad2 },
];

export function SpaceNavigation({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const current = pathname.split("/")[1];
  return <nav aria-label="Your spaces" className="space-navigation">
    <Link to="/" className={cn("v2-nav-link", pathname === "/" && "active")} aria-current={pathname === "/" ? "page" : undefined} title={collapsed ? "Overview" : undefined} onClick={onNavigate}>
      <Home size={18} /><span className="space-nav-label">Overview</span>
    </Link>
    {["Finance", "Utilities"].map(group => <div className="space-nav-group" key={group}>
      <p className="v2-nav-label">{group}</p>
      {spaceDestinations.filter(item => item.group === group).map(item => {
        const active = current === item.id || (item.id === "finance" && current === "spend");
        return <Link key={item.id} to="/$module" params={{ module: item.id }} onClick={onNavigate} title={collapsed ? item.title : undefined} className={cn("v2-nav-link", active && "active")} aria-current={active ? "page" : undefined}>
          <item.icon size={18} /><span className="space-nav-label">{item.title}</span>{active && <span className="nav-active-dot" />}
        </Link>;
      })}
    </div>)}
    <Link to="/$module/$" params={{ module: "spend", _splat: "settings" }} onClick={onNavigate} className="v2-nav-link space-settings" title={collapsed ? "Settings" : undefined}><Settings size={18} /><span className="space-nav-label">Settings</span></Link>
  </nav>;
}
