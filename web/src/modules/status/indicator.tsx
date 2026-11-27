import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { Flame } from "lucide-react";
import { statusStore } from "./lib/store";
import { heaterStatus } from "./lib/schedule";
export function useHeaterClock() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(timer); window.removeEventListener("focus", tick); };
  }, []);
  return now;
}
export function useHeaterStatus() {
  const schedule = useSyncExternalStore(statusStore.subscribe, statusStore.get, statusStore.getServer);
  const now = useHeaterClock();
  return { schedule, status: heaterStatus(schedule, now ?? 0), now };
}
export function HeaterIndicator() {
  const { status } = useHeaterStatus();
  const storage = useSyncExternalStore(statusStore.subscribeStorage, statusStore.getStorage, statusStore.getServerStorage);
  const pending = storage.status === "boot" || storage.status === "loading";
  const unavailable = storage.status === "error" && (!storage.source || storage.source === "default");
  return <Link to="/$module/$" params={{ module: "status", _splat: "electric-heater-schedule" }}
    title="Таны хадгалан үлдээсэн хуваарийн дагуу" className={`heater-indicator ${status.on ? "heater-on" : ""}`}>
    <Flame size={15} /><span>{pending ? "Дулааны төхөөрөмжийг татаж байна…" : unavailable ? "Халаалтны байдал байхгүй байна" : status.label}</span>
  </Link>;
}
