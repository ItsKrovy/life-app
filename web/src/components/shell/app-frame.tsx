import { BackgroundSync } from "./background-sync";
import { ModuleDataBoundary } from "./module-data-boundary";
import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { Home, LogOut, Moon, Sun, Settings, ChevronRight } from "lucide-react";
import { logout } from "@/lib/auth.functions";
import { clearCachedAuthStatus } from "@/lib/offline";
import { FinanceNavigation, financeIds } from "@/modules/finance/navigation";
import { UtilityNavigation, utilityIds } from "@/modules/status/navigation";
import { HeaterIndicator } from "@/modules/status/indicator";
import { WeatherIndicator } from "@/modules/status/weather";
import { WeatherSync } from "@/modules/status/use-weather";
import { FastingIndicator } from "@/modules/fasting/indicator";
import { DocumentSyncIndicator } from "./document-sync-indicator";
import { StorageIndicator } from "@/components/shell/storage-indicator";
import { SyncConflictDialog } from "@/components/shell/sync-conflict-dialog";
import { cn } from "@/lib/utils";
import {
  applyThemeToDom,
  getServerThemeSnapshot,
  getThemeSnapshot,
  subscribeTheme,
  toggleTheme,
} from "@/lib/theme";
import { hydrateAllModules, listModules } from "@/modules/registry";

function isNavActive(pathname: string, href: string, exact: boolean) {
  return exact
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [, currentModule, currentSegment] = pathname.split("/");
  const inFinance = financeIds.includes(currentModule);
  const inUtility = utilityIds.includes(currentModule);
  const navigating = useRouterState({ select: (s) => s.status === "pending" });
  const router = useRouter();
  const navigate = useNavigate();
  const [logoutPending, startLogout] = useTransition();
  const [openSidebar, setOpenSidebar] = useState<string | null>(null);
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );
  const modules = listModules();

  useEffect(() => {
    applyThemeToDom();
    document.body.style.pointerEvents = "";
    document.body.removeAttribute("inert");
    document.body.removeAttribute("data-scroll-locked");
  }, []);

  useEffect(() => {
    void hydrateAllModules();
    for (const mod of listModules()) {
      void router.preloadRoute({
        to: "/$module",
        params: { module: mod.id },
      });
    }
  }, [router]);

  const nav = [
    {
      href: "/",
      label: "Home",
      icon: Home,
      exact: true,
      module: undefined as string | undefined,
    },
    ...modules.map((m) => ({
      href: m.href,
      label: m.shortTitle ?? m.title,
      icon: m.icon,
      exact: false,
      module: m.id,
    })),
  ];

  const renderNav = (withTabs = false) =>
    nav.map((item) => {
      const active = item.module === "finance" ? inFinance : item.module === "status" ? inUtility : isNavActive(pathname, item.href, item.exact);
      const Icon = item.icon;
      const content = (
        <>
          <Icon size={19} />
          <span>{item.label}</span>
          {active && <span className="nav-active-dot" />}
        </>
      );
      const link = item.module ? (
        <Link
          key={item.href}
          to="/$module"
          params={{ module: item.module }}
          className={cn("v2-nav-link", active && "active")}
          aria-current={active ? "page" : undefined}
        >
          {content}
          {withTabs && <ChevronRight size={14} className="v2-nav-chevron" aria-hidden="true" />}
        </Link>
      ) : (
        <Link
          key="home"
          to="/"
          className={cn("v2-nav-link", active && "active")}
          aria-current={active ? "page" : undefined}
        >
          {content}
        </Link>
      );
      if (!withTabs || !item.module) return link;
      const groupModule = item.module;
      return (
        <div key={item.href} className="v2-nav-group"
          onMouseEnter={() => setOpenSidebar(groupModule)}
          onMouseLeave={() => setOpenSidebar(null)}
          onFocus={() => setOpenSidebar(groupModule)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setOpenSidebar(null);
          }}
          onClick={() => setOpenSidebar(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.querySelector("a")?.focus();
              setOpenSidebar(null);
              event.stopPropagation();
            }
          }}
        >
          {link}
          <div className={cn("v2-nav-submenu", openSidebar === item.module && "is-open")}>
            <p className="v2-nav-submenu-title">{item.label}</p>
            {item.module === "finance" ? (
              <FinanceNavigation current={currentModule} className="v2-nav-submenu-links"
                linkClassName="v2-nav-submenu-link" label="Finance tabs" />
            ) : (
              <UtilityNavigation module={currentModule} segment={currentSegment} className="v2-nav-submenu-links"
                linkClassName="v2-nav-submenu-link" label="Utility tabs" />
            )}
          </div>
        </div>
      );
    });

  return (
    <div className="v2-app">
      <BackgroundSync />
      <WeatherSync />
      {navigating && (
        <div
          className="navigation-progress"
          role="status"
          aria-label="Loading page"
        >
          <span />
        </div>
      )}
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <aside className="v2-sidebar">
        <Link to="/" className="v2-brand" aria-label="Life home">
          <span className="v2-brand-mark">
            l<span>ı</span>
          </span>
          <span>
            life<span className="v2-brand-period">.</span>
          </span>
          <sup>02</sup>
        </Link>
        <p className="v2-sidebar-caption">A LITTLE MORE INTENTIONAL</p>
        <p className="v2-nav-label">YOUR SPACE</p>
        <nav aria-label="Primary">{renderNav(true)}</nav>
        <div className="v2-sidebar-note">
          <span className="v2-note-art" aria-hidden="true">
            ✳
          </span>
          <p>
            Small steps.
            <br />
            <strong>A fuller life.</strong>
          </p>
          <span>Make room for what matters.</span>
        </div>
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
          className="v2-nav-link v2-settings"
        >
          <Settings size={18} />
          <span>Settings</span>
        </Link>
        <div className="v2-profile">
          <div className="v2-avatar">Y</div>
          <div>
            <strong>Your personal space</strong>
            <span>One day at a time</span>
          </div>
        </div>
      </aside>
      <div className="v2-workspace">
        <header className="v2-topbar">
          <div className="v2-breadcrumb">
            <span>My space</span>
            <ChevronRight size={14} />
            <strong>
              {pathname === "/"
                ? "Overview"
                : inFinance ? "Finance" : inUtility ? "Utility" : (modules.find((m) => pathname.startsWith(m.href))?.title ??
                  "Overview")}
            </strong>
          </div>
          <div className="v2-statusbar" aria-label="Active trackers">
            <WeatherIndicator />
            <HeaterIndicator />
            <FastingIndicator />
          </div>
          <div className="v2-tools">
            <StorageIndicator />
            <DocumentSyncIndicator />
            <button
              className="v2-icon-button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark" ? "Use light theme" : "Use dark theme"
              }
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              className="v2-icon-button"
              aria-label="Log out"
              disabled={logoutPending}
              onClick={() =>
                startLogout(async () => {
                  try {
                    await logout();
                  } catch {
                    /* Existing offline logout behavior. */
                  }
                  clearCachedAuthStatus();
                  await navigate({
                    to: "/login",
                    search: { from: undefined },
                    replace: true,
                  });
                })
              }
            >
              <LogOut size={17} />
            </button>
            <div className="v2-avatar small" aria-hidden="true">
              Y
            </div>
          </div>
        </header>
        <main id="main-content" className="v2-main">
          {inFinance && <FinanceNavigation current={currentModule} />}
          {inUtility && <UtilityNavigation module={currentModule} segment={currentSegment} />}
          <ModuleDataBoundary
            module={
              pathname.split("/")[1] === "spend" ? "" : pathname.split("/")[1]
            }
          >
            {children}
          </ModuleDataBoundary>
        </main>
      </div>
      <nav aria-label="Mobile primary" className="v2-mobile-nav" style={{ gridTemplateColumns: `repeat(${modules.length + 1}, minmax(0, 1fr))` }}>
        {renderNav()}
      </nav>
      <SyncConflictDialog />
    </div>
  );
}
