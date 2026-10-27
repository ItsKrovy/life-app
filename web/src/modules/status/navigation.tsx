import { Link } from "@tanstack/react-router";
import { Clapperboard, CloudSun, Flame, GraduationCap, NotebookPen, Timer } from "lucide-react";

export const utilityIds = ["status", "fasting", "korean", "movies", "notes"];

const utilityLinks = [
  { module: "status", segment: "electric-heater-schedule", label: "Heater", Icon: Flame },
  { module: "status", segment: "weather", label: "Weather", Icon: CloudSun },
  { module: "status", segment: "fasting", label: "Fasting", Icon: Timer },
  { module: "korean", label: "Korean", Icon: GraduationCap },
  { module: "movies", label: "Movies", Icon: Clapperboard },
  { module: "notes", label: "Notes", Icon: NotebookPen },
];

export function statusTab(segment?: string) {
  return segment === "weather" || segment === "fasting" ? segment : "electric-heater-schedule";
}

export function UtilityNavigation({ module, segment, className = "status-tabs", linkClassName = "status-tab", label = "Utility" }: {
  module: string;
  segment?: string;
  className?: string;
  linkClassName?: string;
  label?: string;
}) {
  const current = module === "status" ? statusTab(segment) : module;

  return (
    <nav className={className} aria-label={label}>
      {utilityLinks.map(({ module: target, segment: tab, label, Icon }) => {
        const active = current === (tab ?? target);
        const content = <><Icon size={17} aria-hidden="true" />{label}</>;
        const itemClassName = `${linkClassName}${active ? " active" : ""}`;
        return tab ? (
          <Link key={tab} to="/$module/$" params={{ module: target, _splat: tab }}
            className={itemClassName} aria-current={active ? "page" : undefined}>
            {content}
          </Link>
        ) : (
          <Link key={target} to="/$module" params={{ module: target }}
            className={itemClassName} aria-current={active ? "page" : undefined}>
            {content}
          </Link>
        );
      })}
    </nav>
  );
}
