import { Link } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { meterReminderState, reminderCalendar } from "./lib/cycle-calendar";
import { electricityStore } from "./lib/store";

export function ElectricityReadingReminder() {
  const data = useSyncExternalStore(electricityStore.subscribe, electricityStore.get, electricityStore.getServer);
  const [due, setDue] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      clearTimeout(timer);
      const now = new Date();
      const calendar = reminderCalendar(now);
      setDue(calendar.due);
      timer = setTimeout(check, Math.min(calendar.next.getTime() - now.getTime(), 2_147_483_647));
    }
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const meter = meterReminderState(data);
  const outstanding = meter && meter.startedOn <= due && meter.latestReading < due;
  return (
    <div aria-live="polite">
      {outstanding && (
        <div className="life-surface mb-4 flex flex-wrap items-center justify-between gap-3 border-primary/30 p-3 text-sm">
          <p><strong>Цахилгааны заалт оруулах цаг боллоо.</strong> {due}-ны мөчлөгийн хаалтын заалт дутуу байна.</p>
          <Link to="/$module" params={{ module: "electricity" }} hash="electricity-reading" className="font-medium underline">
            Заалт оруулах
          </Link>
        </div>
      )}
    </div>
  );
}
