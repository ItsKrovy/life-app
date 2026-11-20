import { BackgroundSync } from "./background-sync";
import { ModuleDataBoundary } from "./module-data-boundary";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { Clapperboard, Clock3, LayoutGrid, LockKeyhole, LogOut, Moon, Sun, Sunrise, Wallet } from "lucide-react";
import mark from "../../../daybook/life.svg";
import { Button } from "@/components/ui/button";
import { logout } from "@/lib/auth.functions";
import { clearCachedAuthStatus } from "@/lib/offline";
import { FinanceNavigation, financeIds } from "@/modules/finance/navigation";
import { UtilityNavigation, utilityIds } from "@/modules/status/navigation";
import { HeaterIndicator } from "@/modules/status/indicator";
import { WeatherIndicator } from "@/modules/status/weather";
import { WeatherSync } from "@/modules/status/use-weather";
import { FastingIndicator } from "@/modules/fasting/indicator";
import { DocumentSyncIndicator } from "./document-sync-indicator";
import { StorageIndicator } from "./storage-indicator";
import { SyncConflictDialog } from "./sync-conflict-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { applyThemeToDom, getServerThemeSnapshot, getThemeSnapshot, subscribeTheme, toggleTheme } from "@/lib/theme";
import { hydrateAllModules, listModules } from "@/modules/registry";
import { SpaceNavigation, spaceDestinations } from "./space-navigation";
import { SpaceSearch } from "./space-search";
import "./space-shell.css";

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [, currentModule, currentSegment] = pathname.split("/");
  const inFinance = financeIds.includes(currentModule);
  const inUtility = utilityIds.includes(currentModule);
  const navigating = useRouterState({ select: (state) => state.status === "pending" });
  const router = useRouter();
  const navigate = useNavigate();
  const [logoutPending, startLogout] = useTransition();
  const [indexOpen, setIndexOpen] = useState(false);
  const isToday = pathname === "/";
  const [interactive, setInteractive] = useState(false);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  const destination = spaceDestinations.find(item => item.id === currentModule || (item.id === "finance" && currentModule === "spend"));

  useEffect(() => {
    applyThemeToDom();
    document.body.style.pointerEvents = "";
    document.body.removeAttribute("inert");
    document.body.removeAttribute("data-scroll-locked");
    setInteractive(true);
  }, []);
  useEffect(() => {
    void hydrateAllModules();
    for (const mod of listModules()) void router.preloadRoute({ to: "/$module", params: { module: mod.id } });
  }, [router]);

  return <div className="v2-app life-three daybook-app">
    <BackgroundSync /><WeatherSync />
    {navigating && <div className="navigation-progress" role="status" aria-label="Loading page"><span /></div>}
    <a href="#main-content" className="skip-link">Skip to content</a>
    <header className="daybook-topbar">
      <div className="daybook-topbar-inner">
        <Link to="/" className="daybook-brand" aria-label="Life home"><img src={mark} width="30" height="30" alt="" /><span>life<em>.</em></span></Link>
        <nav className="daybook-nav" aria-label="Primary workspaces">
          <Link to="/" aria-current={isToday ? "page" : undefined}><Sunrise size={17} aria-hidden="true" />Today</Link>
          <Link to="/$module" params={{ module: "finance" }} aria-current={inFinance ? "page" : undefined}><Wallet size={17} aria-hidden="true" />Money</Link>
          <Link to="/$module" params={{ module: "fasting" }} aria-current={currentModule === "fasting" ? "page" : undefined}><Clock3 size={17} aria-hidden="true" />Fasting</Link>
          <Link to="/$module" params={{ module: "movies" }} aria-current={currentModule === "movies" ? "page" : undefined}><Clapperboard size={17} aria-hidden="true" />Cinema</Link>
          <Dialog open={indexOpen} onOpenChange={setIndexOpen}>
            <DialogTrigger asChild><button type="button"><LayoutGrid size={17} aria-hidden="true" />Index</button></DialogTrigger>
            <DialogContent className="daybook-index"><DialogTitle>Your spaces</DialogTitle><DialogDescription>Open a workspace or change your settings.</DialogDescription><SpaceNavigation onNavigate={() => setIndexOpen(false)} /></DialogContent>
          </Dialog>
        </nav>
        <div className="v2-tools"><SpaceSearch /><DocumentSyncIndicator />
          <Button variant="ghost" size="icon" disabled={!interactive} onClick={toggleTheme} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</Button>
          <Button variant="ghost" size="icon" aria-label="Log out" disabled={!interactive || logoutPending} onClick={() => startLogout(async () => {
            try { await logout(); } catch { /* Existing offline logout behavior. */ }
            clearCachedAuthStatus();
            await navigate({ to: "/login", search: { from: undefined }, replace: true });
          })}><LogOut size={17} /></Button>
        </div>
      </div>
    </header>
    <main id="main-content" className={cn("v2-main daybook-main", isToday && "daybook-main-today")} tabIndex={-1}>
      {!isToday && <div className="space-context-row"><div className="space-context-meta"><span className="space-context-label">{destination?.group ?? "YOUR SPACE"}</span><div className="space-storage"><StorageIndicator /></div></div><div className="v2-statusbar" aria-label="Active trackers"><WeatherIndicator /><HeaterIndicator /><FastingIndicator /></div></div>}
      {inFinance && <FinanceNavigation current={currentModule} />}
      {inUtility && <UtilityNavigation module={currentModule} segment={currentSegment} />}
      <ModuleDataBoundary module={currentModule === "spend" ? "" : currentModule} segment={currentSegment}>{children}</ModuleDataBoundary>
      <footer className="daybook-footer"><span><LockKeyhole size={13} aria-hidden="true" /> Life Daybook</span>{isToday ? <div className="v2-statusbar" aria-label="Tracker and storage status"><HeaterIndicator /><StorageIndicator /></div> : <span>One day at a time.</span>}</footer>
    </main>
    <SyncConflictDialog />
  </div>;
}
