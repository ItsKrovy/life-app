import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { DataBoundary } from "@/components/ui/data-loading";
import { statusStore } from "./lib/store";
import { useHeaterStatus } from "./indicator";
import { heaterDayStart } from "./lib/schedule";
import { HeaterDailySummary } from "./daily-summary";
import { ScheduleForm } from "./schedule-form";
import { HeaterPlayground } from "./playground";

export function HeaterStatus({ playground = false }: { playground?: boolean }) {
  return <div className="max-w-2xl space-y-4">
    <nav aria-label="Heater schedule views" className="flex flex-wrap gap-2">
      <Link to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule" }} aria-current={!playground ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm ${!playground ? "bg-muted font-semibold" : ""}`}>Saved schedule</Link>
      <Link to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule/playground" }} aria-current={playground ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm ${playground ? "bg-muted font-semibold" : ""}`}>Playground</Link>
    </nav>
    {playground ? <HeaterPlayground /> : <SavedHeaterSchedule />}
  </div>;
}

function SavedHeaterSchedule() {
  const { schedule, status, now } = useHeaterStatus();
  const storage = useSyncExternalStore(statusStore.subscribeStorage, statusStore.getStorage, statusStore.getServerStorage);
  return <DataBoundary source={statusStore} label="Loading heater schedule…">
      <section className="rounded-2xl border bg-card p-5 sm:p-7 max-w-2xl space-y-5">
        <div><h2 className="text-xl font-semibold">Electric heater schedule</h2><p className="mt-2 text-lg" role="status">{status.label}</p>
          {status.nextAt && <p className="text-sm text-muted-foreground">{status.on ? "Turns off" : "Turns on"} at {new Date(status.nextAt).toLocaleString(undefined, { timeZone: "Asia/Ulaanbaatar" })} (Ulaanbaatar)</p>}
          <p className="mt-2 text-sm text-muted-foreground">Based on the schedule you save. This does not control or read the heater.</p></div>
        {now !== null && <HeaterDailySummary schedule={schedule} dayStart={heaterDayStart(now)} />}
        <ScheduleForm schedule={schedule} now={now} onSave={statusStore.set} saveDisabled={storage.status === "conflict"}>
          <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Schedule synced" : storage.status === "syncing" ? "Saving…" : storage.error ?? "Saved on this device · sync pending."}</p>
        </ScheduleForm>
      </section>
    </DataBoundary>;
}
