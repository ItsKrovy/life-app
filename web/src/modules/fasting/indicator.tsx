import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { anchoredNow, fastingStore } from "./lib/store";
import { activeSession, durationLabel, timing, type FastingSession } from "./lib/types";

function ActiveFastingIndicator({ session }: { session: FastingSession }) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const resume = () => {
      clearInterval(timer);
      if (!document.hidden) {
        setNow(anchoredNow());
        timer = setInterval(() => setNow(anchoredNow()), 1000);
      }
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, []);

  const state = now === null ? null : timing(session, now);
  const minutes = Math.ceil((state?.remaining ?? session.plannedDurationSeconds) / 60);
  const clock = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  const detail = state?.goalReached
    ? "Goal time reached · your fast continues until you end it"
    : `${durationLabel(state?.remaining ?? session.plannedDurationSeconds)} remaining`;

  return (
    <Link
      to="/$module"
      params={{ module: "fasting" }}
      className="fasting-indicator"
      aria-label="Open active fast"
      title={`${durationLabel(session.plannedDurationSeconds)} planned · ${detail}`}
    >
      <span aria-hidden="true">·</span>
      <span role="timer" aria-label="Remaining fasting time" aria-live="off" className="font-mono tabular-nums">
        {now === null ? "—" : clock}
      </span>
    </Link>
  );
}

export function FastingIndicator() {
  const data = useSyncExternalStore(fastingStore.subscribe, fastingStore.get, fastingStore.getServer);
  const session = activeSession(data);
  return session ? <ActiveFastingIndicator key={session.id} session={session} /> : null;
}
