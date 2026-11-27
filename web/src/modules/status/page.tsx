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
      <div><p className="v2-eyebrow">ХЭРЭГСЛҮҮД</p><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Өдөр тутмын хэрэглээ</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">Таны гэр, цаг агаар, оройтон, суралцах, үзэх жагсаалт, тэмдэглэлүүд нэг газарт.</p>
      </div>
    </header>
    {current === "weather" && <WeatherStatus />}
    {current === "fasting" && <FastingStatus />}
  </div>;
}
