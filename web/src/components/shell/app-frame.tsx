import { version } from "../../../package.json";
import { BackgroundSync } from "./background-sync";
import { ModuleDataBoundary } from "./module-data-boundary";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { Home, LogOut, Moon, Sun, ChevronRight, PanelLeftClose, PanelLeftOpen, LayoutGrid, Wallet, NotebookPen, Layers, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { logout } from "@/lib/auth.functions";
import { clearCachedAuthStatus } from "@/lib/offline";
import { FinanceNavigation, financeIds } from "@/modules/finance/navigation";
import { UtilityNavigation, utilityIds } from "@/modules/status/navigation";
import { HeaterIndicator } from "@/modules/status/indicator";
import { WeatherIndicator } from "@/modules/status/weather";
import { WeatherSync } from "@/modules/status/use-weather";
import { FastingIndicator } from "@/modules/fasting/indicator";
import { ElectricityReadingReminder } from "@/modules/electricity/reading-reminder";
import { DocumentSyncIndicator } from "./document-sync-indicator";
import { StorageIndicator } from "./storage-indicator";
import { SyncConflictDialog } from "./sync-conflict-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { applyThemeToDom, getServerThemeSnapshot, getThemeSnapshot, subscribeTheme, toggleTheme } from "@/lib/theme";
import { hydrateAllModules, listModules } from "@/modules/registry";
import { SpaceNavigation, spaceDestinations, spaceGroupLabels } from "./space-navigation";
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
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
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

  return <div className={cn("v2-app life-three", collapsed && "sidebar-collapsed")}>
    <BackgroundSync /><WeatherSync />
    {navigating && <div className="navigation-progress" role="status" aria-label="Хуудас ачаалж байна"><span /></div>}
    <a href="#main-content" className="skip-link">Үндсэн агуулга руу очих</a>
    <aside className="v2-sidebar">
      <Link to="/" className="v2-brand" aria-label="Life-ийн нүүр"><span className="space-brand-icon"><Layers size={18} /></span><span className="space-brand-name">Life<span className="v2-brand-period">.</span></span></Link>
      <p className="v2-sidebar-caption">Таны хувийн орон зай</p>
      <SpaceNavigation collapsed={collapsed} />
      <div className="space-sidebar-bottom"><span className="space-private"><LockKeyhole size={12} />Зөвхөн танд</span><Button variant="ghost" size="icon" disabled={!interactive} onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? "Хажуугийн цэсийг дэлгэх" : "Хажуугийн цэсийг хураах"} aria-expanded={!collapsed}>{collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</Button></div>
    </aside>
    <div className="v2-workspace">
      <header className="v2-topbar">
        <div className="v2-breadcrumb"><span>Миний орон зай</span><ChevronRight size={14} /><strong>{destination?.title ?? "Тойм"}</strong></div>
        <div className="v2-tools">
          <SpaceSearch />
          <span className="space-topbar-divider" aria-hidden="true" />
          <DocumentSyncIndicator />
          <Button variant="ghost" size="icon" disabled={!interactive} onClick={toggleTheme} aria-label={theme === "dark" ? "Гэрэлтэй горимд шилжих" : "Бараан горимд шилжих"}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</Button>
          <Button variant="ghost" size="icon" aria-label="Гарах" disabled={!interactive || logoutPending} onClick={() => startLogout(async () => {
            try { await logout(); } catch { /* Existing offline logout behavior. */ }
            clearCachedAuthStatus();
            await navigate({ to: "/login", search: { from: undefined }, replace: true });
          })}><LogOut size={17} /></Button>
        </div>
      </header>
      <main id="main-content" className="v2-main">
        <div className="space-context-row"><div className="space-context-meta"><span className="space-context-label">{pathname === "/" ? "ЕРӨНХИЙ ТОЙМ" : destination ? spaceGroupLabels[destination.group] : "ТАНЫ ОРОН ЗАЙ"}</span><div className="space-storage"><StorageIndicator /></div></div><div className="v2-statusbar" aria-label="Идэвхтэй хэсгүүд"><WeatherIndicator /><HeaterIndicator /><FastingIndicator /></div></div>
        {inFinance && <FinanceNavigation current={currentModule} />}
        {inUtility && <UtilityNavigation module={currentModule} segment={currentSegment} />}
        <ElectricityReadingReminder />
        <ModuleDataBoundary module={currentModule === "spend" ? "" : currentModule} segment={currentSegment}>{children}</ModuleDataBoundary>
        <footer className="space-footer"><span>Life {version}</span></footer>
      </main>
    </div>
    <nav aria-label="Гар утасны үндсэн цэс" className="v2-mobile-nav">
      <Link to="/" className={cn("v2-nav-link", pathname === "/" && "active")} aria-current={pathname === "/" ? "page" : undefined}><Home size={20} /><span>Нүүр</span></Link>
      <Link to="/$module" params={{ module: "finance" }} className={cn("v2-nav-link", inFinance && "active")}><Wallet size={20} /><span>Санхүү</span></Link>
      <Link to="/$module" params={{ module: "notes" }} className={cn("v2-nav-link", currentModule === "notes" && "active")}><NotebookPen size={20} /><span>Тэмдэглэл</span></Link>
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}><DialogTrigger asChild><button className="v2-nav-link" disabled={!interactive}><LayoutGrid size={20} /><span>Бусад</span></button></DialogTrigger><DialogContent className="space-mobile-sheet"><DialogTitle>Таны хэсгүүд</DialogTitle><DialogDescription>Таны өдрийг бүрдүүлдэг бүх зүйл.</DialogDescription><SpaceNavigation onNavigate={() => setMobileOpen(false)} /></DialogContent></Dialog>
    </nav>
    <SyncConflictDialog />
  </div>;
}
