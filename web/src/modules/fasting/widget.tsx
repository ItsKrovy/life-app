import { useSyncExternalStore } from "react";
import { Timer } from "lucide-react";
import { fastingStore } from "./lib/store";
import { activeSession, durationLabel, plannedDurationLabel } from "./lib/types";
export function FastingWidget() {
  const data = useSyncExternalStore(
    fastingStore.subscribe,
    fastingStore.get,
    fastingStore.getServer,
  );
  const active = activeSession(data);
  const latest = data.sessions
    .filter((s) => !s.deletedAt && s.endedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return (
    <div className="space-y-2">
      <Timer className="text-[var(--accent-foreground)]" size={24} />
      <h3 className="text-lg font-semibold">Мацаг</h3>
      <p className="text-sm text-[var(--muted-foreground)]">
        {active
          ? `${plannedDurationLabel(active.plannedDurationSeconds)} · мацаг үргэлжилж байна`
          : latest
            ? `Сүүлд бүртгэсэн мацаг · ${durationLabel((Date.parse(latest.endedAt!) - Date.parse(latest.startedAt)) / 1000)}`
            : "Мацгийн үргэлжлэх хугацаагаа сонгож бүртгээрэй."}
      </p>
      <span className="text-sm text-[var(--accent-foreground)]">
        {active ? "Мацгаа харах →" : "Мацаг бүртгэх →"}
      </span>
    </div>
  );
}
