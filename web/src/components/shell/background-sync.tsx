import { useEffect } from "react";
import { scheduleQuarterHours } from "@/lib/quarter-hour";
import { refreshDocuments } from "@/lib/sync-registry";
import { startForegroundSync } from "@/lib/foreground-sync";

export function BackgroundSync() {
  useEffect(() => {
    const stopForegroundSync = startForegroundSync(refreshDocuments);
    const stopSchedule = scheduleQuarterHours(() => {
      if (navigator.onLine && !document.hidden) void refreshDocuments();
    });
    return () => {
      stopForegroundSync();
      stopSchedule();
    };
  }, []);
  return null;
}
