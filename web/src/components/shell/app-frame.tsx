import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { format } from "date-fns";
import { mn } from "date-fns/locale";
import { Home, LogOut, Moon, Sun, LayoutGrid, Wallet, NotebookPen, Plus } from "lucide-react";
import { BellIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { version } from "../../../package.json";
import lifeMark from "@/assets/life.svg";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { logout } from "@/lib/auth.functions";
import { clearCachedAuthStatus } from "@/lib/offline";
import { cn } from "@/lib/utils";
import {
  applyThemeToDom,
  getServerThemeSnapshot,
  getThemeSnapshot,
  subscribeTheme,
  toggleTheme,
} from "@/lib/theme";
import { FinanceNavigation, financeIds } from "@/modules/finance/navigation";
import { UtilityNavigation, utilityIds } from "@/modules/status/navigation";
import { HeaterIndicator } from "@/modules/status/indicator";
import { WeatherIndicator } from "@/modules/status/weather";
import { WeatherSync } from "@/modules/status/use-weather";
import { FastingIndicator } from "@/modules/fasting/indicator";
import { ElectricityReadingReminder } from "@/modules/electricity/reading-reminder";
import { AddExpenseDialog } from "@/modules/spend/components/AddExpenseDialog";
import { hydrateAllModules, listModules } from "@/modules/registry";
import { BackgroundSync } from "./background-sync";
import { ModuleDataBoundary } from "./module-data-boundary";
import { DocumentSyncIndicator } from "./document-sync-indicator";
import { StorageIndicator } from "./storage-indicator";
import { SyncConflictDialog } from "./sync-conflict-dialog";
import { SpaceNavigation } from "./space-navigation";
import { SpaceSearch } from "./space-search";
import { useLocalDay } from "./use-local-day";
import "./space-shell.css";

function WorkspaceDate({ privateWorkspace }: { privateWorkspace: boolean }) {
  const today = useLocalDay();
  return (
    <div className="workspace-date">
      {today && (
        <time dateTime={format(today, "yyyy-MM-dd")}>
          {format(today, "yyyy 'оны' M-'р' 'сарын' d, EEEE 'гараг'", { locale: mn })}
        </time>
      )}
      <div className="v2-statusbar" aria-label="Идэвхтэй хэсгүүд">
        {!privateWorkspace && <WeatherIndicator />}
        <HeaterIndicator />
        <FastingIndicator />
      </div>
      <div className="space-sync">
        {!privateWorkspace && <DocumentSyncIndicator />}
      </div>
    </div>
  );
}

export function AppFrame({ children, privateWorkspace = false }: { children: React.ReactNode; privateWorkspace?: boolean }) {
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
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);

  const home = pathname === "/";
  const hasLocalCapture = (currentModule === "spend" || currentModule === "finance") && !currentSegment;

  useEffect(() => {
    applyThemeToDom();
    document.body.style.pointerEvents = "";
    document.body.removeAttribute("inert");
    document.body.removeAttribute("data-scroll-locked");
    setInteractive(true);
  }, []);
  useEffect(() => {
    if (privateWorkspace) return;
    void hydrateAllModules();
    for (const mod of listModules()) void router.preloadRoute({ to: "/$module", params: { module: mod.id } });
  }, [privateWorkspace, router]);

  return (
    <div className={cn("v2-app life-three", collapsed && "sidebar-collapsed")}>
      {!privateWorkspace && <><BackgroundSync /><WeatherSync /></>}
      {navigating && (
        <div className="navigation-progress" role="status" aria-label="Хуудас ачаалж байна">
          <span />
        </div>
      )}
      <a href="#main-content" className="skip-link">
        Үндсэн агуулга руу очих
      </a>
      <aside className="v2-sidebar">
        <div className="space-brand-row">
          <Link to="/" className="v2-brand" aria-label="Life-ийн нүүр">
            <img src={lifeMark} width={38} height={38} alt="" />
            <span className="space-brand-name">Life</span>
          </Link>
          <Button
            variant="ghost"
            size="icon"
            disabled={!interactive}
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Хажуугийн цэсийг дэлгэх" : "Хажуугийн цэсийг хураах"}
            aria-expanded={!collapsed}
          >
            <SidebarSimpleIcon size={20} />
          </Button>
        </div>
        <SpaceNavigation collapsed={collapsed} />
      </aside>
      <div className="v2-workspace">
        <header className="v2-topbar">
          <div className="workspace-title">
            {home ? (
              <h1>Өдрийн тойм</h1>
            ) : (
              <Link className="workspace-return" to="/">
                <img src={lifeMark} width={25} height={25} alt="" /> Life
              </Link>
            )}
            <WorkspaceDate privateWorkspace={privateWorkspace} />
          </div>
          <div className="v2-tools">
            <SpaceSearch />
            <Link
              className="space-tool"
              to="/$module"
              params={{ module: "life-inbox" }}
              aria-label="Мэдэгдэл"
              title="Life Inbox"
            >
              <BellIcon size={21} />
            </Link>
            <Button
              className="space-tool"
              variant="ghost"
              size="icon"
              disabled={!interactive}
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Гэрэлтэй горимд шилжих" : "Бараан горимд шилжих"}
            >
              {theme === "dark" ? <Sun /> : <Moon />}
            </Button>
            {!hasLocalCapture && (
              <Button
                className="space-add"
                disabled={!interactive}
                onClick={() => setExpenseOpen(true)}
                aria-label="Зарлага нэмэх"
              >
                <Plus />
                <span>Зарлага нэмэх</span>
              </Button>
            )}
          </div>
        </header>
        <main id="main-content" className="v2-main">
          {inFinance && <FinanceNavigation current={currentModule} />}
          {inUtility && <UtilityNavigation module={currentModule} segment={currentSegment} />}
          <ElectricityReadingReminder />
          <ModuleDataBoundary
            module={currentModule === "spend" ? "" : currentModule}
            segment={currentSegment}
          >
            {children}
          </ModuleDataBoundary>
          <footer className="space-footer">
            <span>Life {version}</span>
            {!privateWorkspace && <>
              <StorageIndicator />
              <Button
                variant="ghost"
                aria-label="Гарах"
                disabled={!interactive || logoutPending}
                onClick={() =>
                  startLogout(async () => {
                    try {
                      await logout();
                    } catch {
                      /* Existing offline logout behavior. */
                    }
                    clearCachedAuthStatus();
                    await navigate({ to: "/login", search: { from: undefined }, replace: true });
                  })
                }
              >
                <LogOut size={17} />
                Гарах
              </Button>
            </>}
          </footer>
        </main>
      </div>
      <nav aria-label="Гар утасны үндсэн цэс" className="v2-mobile-nav">
        <Link to="/" className={cn("v2-nav-link", home && "active")} aria-current={home ? "page" : undefined}>
          <Home size={20} />
          <span>Нүүр</span>
        </Link>
        <Link
          to="/$module"
          params={{ module: "finance" }}
          className={cn("v2-nav-link", inFinance && "active")}
        >
          <Wallet size={20} />
          <span>Санхүү</span>
        </Link>
        <Link
          to="/$module"
          params={{ module: "notes" }}
          className={cn("v2-nav-link", currentModule === "notes" && "active")}
        >
          <NotebookPen size={20} />
          <span>Тэмдэглэл</span>
        </Link>
        <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
          <DialogTrigger asChild>
            <button className="v2-nav-link" disabled={!interactive}>
              <LayoutGrid size={20} />
              <span>Бусад</span>
            </button>
          </DialogTrigger>
          <DialogContent className="space-mobile-sheet">
            <DialogTitle>Таны хэсгүүд</DialogTitle>
            <DialogDescription className="sr-only">Хуудас сонгох</DialogDescription>
            <SpaceNavigation onNavigate={() => setMobileOpen(false)} />
          </DialogContent>
        </Dialog>
      </nav>
      {expenseOpen && (
        <ModuleDataBoundary module="spend">
          <AddExpenseDialog open onOpenChange={setExpenseOpen} />
        </ModuleDataBoundary>
      )}
      {!privateWorkspace && <SyncConflictDialog />}
    </div>
  );
}
