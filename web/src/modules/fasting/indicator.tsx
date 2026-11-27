import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { anchoredNow, fastingStore } from "./lib/store";
import { activeSession, durationLabel, plannedDurationLabel, timing, type FastingSession } from "./lib/types";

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
  const marathon = session.plannedDurationSeconds === null;
  const minutes = marathon
    ? Math.floor((state?.elapsed ?? 0) / 60)
    : Math.ceil((state?.remaining ?? session.plannedDurationSeconds ?? 0) / 60);
  const clock = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  const detail = marathon ? `${durationLabel(state?.elapsed ?? 0)} өнгөрсөн` : state?.goalReached
    ? "Зорьсон хугацаанд хүрлээ · мацгаа бүртгэж дуусгах хүртэл үргэлжилнэ"
    : `${durationLabel(state?.remaining ?? session.plannedDurationSeconds ?? 0)} үлдсэн`;

  return (
    <Link
      to="/$module"
      params={{ module: "fasting" }}
      className="fasting-indicator"
      aria-label="Идэвхтэй мацаг нээх"
      title={`${plannedDurationLabel(session.plannedDurationSeconds)} · ${detail}`}
    >
      <span aria-hidden="true">·</span>
      <span role="timer" aria-label={marathon ? "Өнгөрсөн мацгийн хугацаа" : "Мацаг дуусах хүртэл"} aria-live="off" className="font-mono tabular-nums">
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
