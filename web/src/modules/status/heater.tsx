import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { DataBoundary } from "@/components/ui/data-loading";
import { statusStore } from "./lib/store";
import { useHeaterStatus } from "./indicator";
import { HEATER_TIME_ZONE } from "./lib/schedule";
import { ScheduleForm } from "./schedule-form";
import { HeaterPlayground } from "./playground";

export function HeaterStatus({ playground = false }: { playground?: boolean }) {
  return <div className="space-y-3">
    <nav aria-label="Халаагуурын хуваарийн цэс" className="flex flex-wrap gap-2">
      <Link to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule" }} aria-current={!playground ? "page" : undefined} className={`rounded-lg border px-3 py-1.5 text-sm ${!playground ? "bg-muted font-semibold" : ""}`}>Хадгалсан хуваарь</Link>
      <Link to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule/playground" }} aria-current={playground ? "page" : undefined} className={`rounded-lg border px-3 py-1.5 text-sm ${playground ? "bg-muted font-semibold" : ""}`}>Хуваарь турших</Link>
    </nav>
    {playground ? <HeaterPlayground /> : <SavedHeaterSchedule />}
  </div>;
}

function SavedHeaterSchedule() {
  const { schedule, status, now } = useHeaterStatus();
  const storage = useSyncExternalStore(statusStore.subscribeStorage, statusStore.getStorage, statusStore.getServerStorage);
  return <DataBoundary source={statusStore} label="Халаагуурын хуваарийг ачаалж байна…">
      <section className="space-y-4 rounded-2xl border bg-card p-3 sm:p-5">
        <div className="space-y-1 border-b pb-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold">Халаагуурын хуваарь</h1>
            <p className="text-xs text-muted-foreground">Улаанбаатарын цаг</p>
          </div>
          <p className="text-sm text-muted-foreground" role="status" title="Хадгалсан хуваарийн дагуу">
            {status.label}
            {status.nextAt && <> · {status.on ? "Унтрах" : "Асах"} цаг {new Date(status.nextAt).toLocaleString("mn-MN", {
              timeZone: HEATER_TIME_ZONE, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
            })}</>}
          </p>
        </div>
        <ScheduleForm schedule={schedule} now={now} onSave={statusStore.set} saveDisabled={storage.status === "conflict"}>
          <p className="text-xs text-muted-foreground" role="status">{storage.status === "synced" ? "Хуваарийг синк хийлээ" : storage.status === "syncing" ? "Хадгалж байна…" : storage.error ?? "Энэ төхөөрөмжид хадгаллаа. Синк хүлээгдэж байна."}</p>
        </ScheduleForm>
      </section>
    </DataBoundary>;
}
