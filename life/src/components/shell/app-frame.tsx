import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useSyncExternalStore, useTransition } from "react";
import { Home, LogOut, Moon, Sun } from "lucide-react";
import { logout } from "@/lib/auth.functions";
import { clearCachedAuthStatus } from "@/lib/offline";
import { Button } from "@/components/ui/button";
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

const accentDot: Record<string, string> = {
  emerald: "bg-emerald-400",
  sky: "bg-sky-400",
  amber: "bg-amber-400",
  violet: "bg-violet-400",
  rose: "bg-rose-400",
  teal: "bg-teal-400",
};

function isNavActive(pathname: string, href: string, exact: boolean) {
  return exact
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const router = useRouter();
  const navigate = useNavigate();
  const [logoutPending, startLogout] = useTransition();
  const theme = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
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
    { href: "/", label: "Home", icon: Home, exact: true, module: undefined as string | undefined },
    ...modules.map((m) => ({
      href: m.href,
      label: m.shortTitle ?? m.title,
      icon: m.icon,
      exact: false,
      module: m.id,
    })),
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute top-0 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-emerald-500/8 blur-[100px]" />
        <div className="absolute right-0 bottom-0 h-[300px] w-[400px] rounded-full bg-sky-500/5 blur-[80px]" />
      </div>

      <div className="relative flex min-h-screen flex-col">
        <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl">
          <div className="grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 sm:h-16 sm:px-6 lg:px-8">
            <Link
              to="/"
              className="flex min-w-0 items-center gap-2.5 justify-self-start"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/15">
                <span
                  className={cn("h-2 w-2 rounded-full", accentDot.emerald)}
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold tracking-tight">
                  Life
                </p>
                <p className="hidden truncate text-[10px] text-zinc-500 sm:block">
                  personal hub
                </p>
              </div>
            </Link>

            <nav
              aria-label="Primary"
              className="hidden items-center rounded-full border border-zinc-800/80 bg-zinc-900/70 p-1 shadow-inner shadow-black/20 md:flex"
            >
              {nav.map((item) => {
                const active = isNavActive(pathname, item.href, item.exact);
                const Icon = item.icon;
                if (!item.module) {
                  return (
                    <Link
                      key={item.href}
                      to="/"
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                        active
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {item.label}
                    </Link>
                  );
                }
                return (
                  <Link
                    key={item.href}
                    to="/$module"
                    params={{ module: item.module }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div className="flex shrink-0 items-center justify-self-end gap-1">
              <StorageIndicator />
              <Button
                size="icon"
                variant="ghost"
                onClick={toggleTheme}
                aria-label="Toggle theme"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Log out"
                disabled={logoutPending}
                onClick={() => {
                  startLogout(async () => {
                    try {
                      await logout();
                    } catch {
                      // Cookie may stay until the next online visit.
                    }
                    clearCachedAuthStatus();
                    await navigate({
                      to: "/login",
                      search: { from: undefined },
                      replace: true,
                    });
                  });
                }}
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </header>

        <main className="relative mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 md:pb-10 lg:px-8 lg:py-10">
          {children}
        </main>

        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-40 grid border-t border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl md:hidden"
          style={{
            gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))`,
          }}
        >
          {nav.map((item) => {
            const active = isNavActive(pathname, item.href, item.exact);
            const Icon = item.icon;
            if (!item.module) {
              return (
                <Link
                  key={item.href}
                  to="/"
                  className={cn(
                    "flex flex-col items-center gap-0.5 px-1 py-2.5 text-[10px] font-medium",
                    active ? "text-emerald-300" : "text-zinc-500"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            }
            return (
              <Link
                key={item.href}
                to="/$module"
                params={{ module: item.module }}
                className={cn(
                  "flex flex-col items-center gap-0.5 px-1 py-2.5 text-[10px] font-medium",
                  active ? "text-emerald-300" : "text-zinc-500"
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <SyncConflictDialog />
    </div>
  );
}
