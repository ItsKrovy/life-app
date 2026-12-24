import * as Popover from "@radix-ui/react-popover";
import { Link, useRouterState } from "@tanstack/react-router";
import { ArrowRightLeft, ChartSpline, ChevronDown, House } from "lucide-react";
import { cn } from "@/lib/utils";
import { spaceDestinations, spaceGroupLabels, type SpaceGroup } from "./space-navigation";

const groups: SpaceGroup[] = ["finance", "personal", "utilities"];

const financeShortcuts = [
  { to: "/$module/$", params: { module: "spend", _splat: "transactions" }, label: "Гүйлгээ" },
  { to: "/$module/$", params: { module: "spend", _splat: "analytics" }, label: "Тайлан" },
] as const;

function activeGroupFor(module: string): SpaceGroup | undefined {
  if (module === "spend" || module === "finance") return "finance";
  return spaceDestinations.find((item) => item.id === module)?.group;
}

export function DockNav() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [, current] = pathname.split("/");
  const activeGroup = activeGroupFor(current);
  return (
    <nav aria-label="Үндсэн цэс" className="dock-nav">
      <Link
        to="/"
        className={cn("dock-link", pathname === "/" && "active")}
        aria-current={pathname === "/" ? "page" : undefined}
      >
        <House size={16} aria-hidden="true" />
        Өнөөдөр
      </Link>
      {groups.map((group) => (
        <Popover.Root key={group}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={cn("dock-link dock-trigger", activeGroup === group && "active")}
              aria-current={activeGroup === group ? "true" : undefined}
            >
              {spaceGroupLabels[group]}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="dock-menu"
              align="start"
              sideOffset={10}
              collisionPadding={14}
              aria-label={spaceGroupLabels[group]}
            >
              <p className="dock-menu-label">{spaceGroupLabels[group]}</p>
              <ul className="dock-menu-list">
                {spaceDestinations
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <li key={item.id}>
                      <Popover.Close asChild>
                        <Link
                          to="/$module"
                          params={{ module: item.id }}
                          className="dock-menu-item"
                          aria-current={current === item.id ? "page" : undefined}
                        >
                          <span className="dock-menu-icon">
                            <item.icon size={18} aria-hidden="true" />
                          </span>
                          <span className="dock-menu-copy">
                            <b>{item.title}</b>
                            <small>{item.description}</small>
                          </span>
                        </Link>
                      </Popover.Close>
                    </li>
                  ))}
              </ul>
              {group === "finance" && (
                <div className="dock-menu-foot">
                  {financeShortcuts.map((shortcut) => (
                    <Popover.Close asChild key={shortcut.label}>
                      <Link
                        to={shortcut.to}
                        params={shortcut.params}
                        className="dock-menu-chip"
                      >
                        {shortcut.label === "Гүйлгээ" ? (
                          <ArrowRightLeft size={14} aria-hidden="true" />
                        ) : (
                          <ChartSpline size={14} aria-hidden="true" />
                        )}
                        {shortcut.label}
                      </Link>
                    </Popover.Close>
                  ))}
                </div>
              )}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ))}
    </nav>
  );
}
