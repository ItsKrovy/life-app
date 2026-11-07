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
      <h3 className="text-lg font-semibold">Fasting</h3>
      <p className="text-sm text-[var(--muted-foreground)]">
        {active
          ? `${plannedDurationLabel(active.plannedDurationSeconds)} · session active`
          : latest
            ? `Last recorded · ${durationLabel((Date.parse(latest.endedAt!) - Date.parse(latest.startedAt)) / 1000)}`
            : "Your time. Your pace. A thoughtful fasting companion."}
      </p>
      <span className="text-sm text-[var(--accent-foreground)]">
        {active ? "Open your fast →" : "Explore Fasting →"}
      </span>
    </div>
  );
}
