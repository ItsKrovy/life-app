import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { Timer } from "lucide-react";
import { DataBoundary } from "@/components/ui/data-loading";
import { FastingIndicator } from "@/modules/fasting/indicator";
import { fastingStore } from "@/modules/fasting/lib/store";
import { activeSession, durationLabel, plannedDurationLabel } from "@/modules/fasting/lib/types";

function FastingSummary() {
  const data = useSyncExternalStore(fastingStore.subscribe, fastingStore.get, fastingStore.getServer);
  const active = activeSession(data);
  const latest = data.sessions.filter(session => !session.deletedAt && session.endedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return <div className="space-y-4">
    <p className="text-2xl font-semibold">{active ? "Fast in progress" : "No active fast"}</p>
    {active ? <>
      <p className="text-sm text-[var(--muted-foreground)]">{plannedDurationLabel(active.plannedDurationSeconds)} · Started {new Date(active.startedAt).toLocaleString()}</p>
      <div className="status-fasting-countdown"><span className="text-sm text-[var(--muted-foreground)]">{active.plannedDurationSeconds === null ? "Elapsed" : "Remaining"}</span><FastingIndicator /></div>
    </> : <p className="text-sm text-[var(--muted-foreground)]">{latest
      ? `Last fast · ${durationLabel((Date.parse(latest.endedAt!) - Date.parse(latest.startedAt)) / 1000)}`
      : "Start a fast to see your progress here."}</p>}
    <Link to="/$module" params={{ module: "fasting" }} className="v2-primary-button inline-flex">Open Fasting</Link>
  </div>;
}

export function FastingStatus() {
  return <section className="max-w-2xl space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-7" aria-labelledby="fasting-status-heading">
    <h2 id="fasting-status-heading" className="flex items-center gap-2 text-xl font-semibold"><Timer size={21} aria-hidden="true" />Fasting status</h2>
    <DataBoundary source={fastingStore} label="Loading fasting status…"><FastingSummary /></DataBoundary>
  </section>;
}
