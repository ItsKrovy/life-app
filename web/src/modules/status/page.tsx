import type { ModulePageProps } from "@/modules/types";
import { FastingStatus } from "./fasting";
import { HeaterStatus } from "./heater";
import { WeatherStatus } from "./weather";
import { statusTab } from "./navigation";

export function StatusPage({ segments }: ModulePageProps) {
  const current = statusTab(segments[0]);
  if (current === "electric-heater-schedule") return <HeaterStatus playground={segments[1] === "playground"} />;

  return <div className="space-y-6">
    <header className="life-page-header">
      <div><p className="v2-eyebrow">UTILITY</p><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Everyday utilities</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">Your home, weather, fasting, learning, watchlist, and notes in one place.</p>
      </div>
    </header>
    {current === "weather" && <WeatherStatus />}
    {current === "fasting" && <FastingStatus />}
  </div>;
}
