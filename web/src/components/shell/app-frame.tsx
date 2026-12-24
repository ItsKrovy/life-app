import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { format } from "date-fns";
import { mn } from "date-fns/locale";
import { ArrowLeft, Home, LogOut, Moon, Sun, LayoutGrid, Wallet, NotebookPen, Plus, Settings } from "lucide-react";
import { BellIcon } from "@phosphor-icons/react";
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
import { DockNav } from "./dock-nav";
import { ModuleDataBoundary } from "./module-data-boundary";
import { DocumentSyncIndicator } from "./document-sync-indicator";
import { StorageIndicator } from "./storage-indicator";
import { SyncConflictDialog } from "./sync-conflict-dialog";
import { SpaceNavigation } from "./space-navigation";
import { SpaceSearch } from "./space-search";
import { useLocalDay } from "./use-local-day";
import "./space-shell.css";

function LocalDate() {
  const today = useLocalDay();
  return today ? (
    <time dateTime={format(today, "yyyy-MM-dd")}>
      {format(today, "yyyy 'оны' M-'р' 'сарын' d, EEEE 'гараг'", { locale: mn })}
    </time>
  ) : null;
}

function DayStatus() {
  return (
    <div className="v2-statusbar" aria-label="Идэвхтэй хэсгүүд">
      <WeatherIndicator />
      <HeaterIndicator />
      <FastingIndicator />
    </div>
  );
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [, currentModule, currentSegment] = pathname.split("/");
  const inFinance = financeIds.includes(currentModule);
  const inUtility = utilityIds.includes(currentModule);
  const navigating = useRouterState({ select: (state) => state.status === "pending" });
  const router = useRouter();
  const navigate = useNavigate();
  const [logoutPending, startLogout] = useTransition();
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
    void hydrateAllModules();
    for (const mod of listModules()) void router.preloadRoute({ to: "/$module", params: { module: mod.id } });
  }, [router]);

  return (
    <div className="v2-app life-three">
      <BackgroundSync />
      <WeatherSync />
      {navigating && (
        <div className="navigation-progress" role="status" aria-label="Хуудас ачаалж байна">
          <span />
        </div>
      )}
      <a href="#main-content" className="skip-link">
        Үндсэн агуулга руу очих
      </a>
      <div className="v2-dock">
        <div className="dock-inner">
          <Link to="/" className="v2-brand" aria-label="Life-ийн нүүр">
            <span className="brand-mark">
              <img src={lifeMark} width={34} height={34} alt="" />
            </span>
            <span className="space-brand-name">Life</span>
          </Link>
          <DockNav />
          <div className="dock-tools">
            <SpaceSearch />
            <Link
              className="dock-tool dock-tool-extra"
              to="/$module"
              params={{ module: "life-inbox" }}
              aria-label="Мэдэгдэл"
              title="Life Inbox"
            >
              <BellIcon size={20} />
            </Link>
            <Link
              className="dock-tool dock-tool-extra"
              to="/$module/$"
              params={{ module: "spend", _splat: "settings" }}
              aria-label="Тохиргоо"
              title="Тохиргоо"
            >
              <Settings size={18} aria-hidden="true" />
            </Link>
            <Button
              className="dock-tool dock-theme"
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
        </div>
      </div>
      <div className="v2-workspace">
        {home ? (
          <header className="v2-topbar masthead">
            <div className="masthead-body">
              <p className="masthead-kicker">
                <LocalDate />
              </p>
              <h1>Өдрийн тойм</h1>
              <DayStatus />
            </div>
            <div className="space-sync">
              <DocumentSyncIndicator />
            </div>
          </header>
        ) : (
          <header className="v2-topbar page-topbar">
            <div className="workspace-title">
              <Link className="workspace-return" to="/" aria-label="Life — Нүүр хуудас руу буцах">
                <ArrowLeft size={16} aria-hidden="true" /> Life
              </Link>
              <div className="workspace-date">
                <LocalDate />
                <DayStatus />
                <div className="space-sync">
                  <DocumentSyncIndicator />
                </div>
              </div>
            </div>
          </header>
        )}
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
      <SyncConflictDialog />
    </div>
  );
}
