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
    <p className="text-2xl font-semibold">{active ? "Хурдан хөгжиж байна" : "Үйл ажиллагаагүй хурдан"}</p>
    {active ? <>
      <p className="text-sm text-[var(--muted-foreground)]">{plannedDurationLabel(active.plannedDurationSeconds)} · Эхлэв {new Date(active.startedAt).toLocaleString()}</p>
      <div className="status-fasting-countdown"><span className="text-sm text-[var(--muted-foreground)]">{active.plannedDurationSeconds === null ? "Өнгөрсөн хугацаа" : "Үлдэгдэл"}</span><FastingIndicator /></div>
    </> : <p className="text-sm text-[var(--muted-foreground)]">{latest
      ? `Сүүлийн хурдан · ${durationLabel((Date.parse(latest.endedAt!) - Date.parse(latest.startedAt)) / 1000)}`
      : "Энд таны дэвшлийг харахын тулд оройтон эхэлнэ үү."}</p>}
    <Link to="/$module" params={{ module: "fasting" }} className="v2-primary-button inline-flex">Нээлттэй оройтон</Link>
  </div>;
}

export function FastingStatus() {
  return <section className="max-w-2xl space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-7" aria-labelledby="fasting-status-heading">
    <h2 id="fasting-status-heading" className="flex items-center gap-2 text-xl font-semibold"><Timer size={21} aria-hidden="true" />Өндөр хоолны байдал</h2>
    <DataBoundary source={fastingStore} label="Өндөр хоолны байдлыг ачаалал…"><FastingSummary /></DataBoundary>
  </section>;
}
