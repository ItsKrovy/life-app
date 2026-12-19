import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Timer } from "lucide-react";
import { fastingStore } from "./lib/store";
import { activeSession, durationLabel, plannedDurationLabel } from "./lib/types";

export function FastingWidget() {
  const data = useSyncExternalStore(fastingStore.subscribe, fastingStore.get, fastingStore.getServer);
  const active = activeSession(data);
  const latest = data.sessions
    .filter((s) => !s.deletedAt && s.endedAt)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return (
    <Link className="panel fasting-link" to="/$module" params={{ module: "fasting" }}>
      <span className="tile purple">
        <Timer size={21} />
      </span>
      <span>
        <b>{active ? "Мацаг үргэлжилж байна" : "Мацаг"}</b>
        <small>
          {active
            ? plannedDurationLabel(active.plannedDurationSeconds)
            : latest?.endedAt
              ? "Сүүлийн мацаг · " +
                durationLabel((Date.parse(latest.endedAt) - Date.parse(latest.startedAt)) / 1000)
              : data.settings.defaultDurationSeconds
                ? "Зорилго · " + durationLabel(data.settings.defaultDurationSeconds)
                : "Мацаг бүртгэх"}
        </small>
      </span>
      <ArrowRight size={18} />
    </Link>
  );
}
