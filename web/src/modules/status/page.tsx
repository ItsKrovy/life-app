import { Link } from "@tanstack/react-router";
import { CloudSun, Flame, Timer, Wallet } from "lucide-react";
import type { ModulePageProps } from "@/modules/types";
import { FinanceStatus } from "./finance";
import { FastingStatus } from "./fasting";
import { HeaterStatus } from "./heater";
import { WeatherStatus } from "./weather";

const tabs = [
  { id: "finance", label: "Finance", Icon: Wallet },
  { id: "electric-heater-schedule", label: "Heater", Icon: Flame },
  { id: "weather", label: "Weather", Icon: CloudSun },
  { id: "fasting", label: "Fasting", Icon: Timer },
] as const;

export function StatusPage({ segments }: ModulePageProps) {
  const selected = segments[0] === "heater" ? "electric-heater-schedule" : segments[0] ?? "finance";
  const current = tabs.some(tab => tab.id === selected) ? selected : "finance";
  return <div className="space-y-6">
    <header className="life-page-header">
      <div><p className="v2-eyebrow">STATUS</p><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Everyday status</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">Your money, home, weather, and active fast at a glance.</p>
      </div>
    </header>
    <nav className="status-tabs" aria-label="Status">
      {tabs.map(({ id, label, Icon }) => <Link key={id} to="/$module/$" params={{ module: "status", _splat: id }}
        className={`status-tab${current === id ? " active" : ""}`} aria-current={current === id ? "page" : undefined}>
        <Icon size={17} aria-hidden="true" />{label}
      </Link>)}
    </nav>
    {current === "finance" && <FinanceStatus />}
    {current === "electric-heater-schedule" && <HeaterStatus />}
    {current === "weather" && <WeatherStatus />}
    {current === "fasting" && <FastingStatus />}
  </div>;
}
