import { useEffect } from "react";
import { useRouterState } from "@tanstack/react-router";
import Pusher from "pusher-js";
import { getRealtimeConfig } from "@/lib/realtime.functions";
import { scheduleQuarterHours } from "@/lib/quarter-hour";
import { refreshDocuments, requestSync } from "@/lib/sync-registry";
import { startForegroundSync } from "@/lib/foreground-sync";

export function BackgroundSync() {
  const pathname = useRouterState({ select: state => state.location.pathname });
  useEffect(() => {
    let stopped = false;
    let client: Pusher | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const paths = new Set<string>();
    const seen = new Set<string>();
    const stopForegroundSync = startForegroundSync(refreshDocuments);
    const stopSchedule = scheduleQuarterHours(() => {
      if (navigator.onLine) void refreshDocuments();
    });
    void getRealtimeConfig().then(config => {
      if (stopped || !config.enabled || !config.key || !config.cluster) return;
      client = new Pusher(config.key, { cluster: config.cluster, forceTLS: true });
      const channel = client.subscribe(config.channel);
      channel.bind("document-changed", (event: { pathname?: string; operationId?: string }) => {
        if (!event.pathname || !event.operationId || seen.has(event.operationId)) return;
        seen.add(event.operationId);
        if (seen.size > 200) seen.delete(seen.values().next().value!);
        paths.add(event.pathname);
        clearTimeout(debounce);
        debounce = setTimeout(() => {
          const changed = [...paths];
          paths.clear();
          void refreshDocuments(changed);
        }, 1500);
      });
    }).catch(() => { /* Scheduled sync remains available. */ });
    return () => {
      stopped = true;
      stopForegroundSync();
      stopSchedule();
      clearTimeout(debounce);
      client?.disconnect();
    };
  }, []);
  useEffect(() => { requestSync(); }, [pathname]);
  return null;
}
