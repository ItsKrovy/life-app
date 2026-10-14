import { useEffect } from "react";
import Pusher from "pusher-js";
import { refreshDocuments } from "@/lib/sync-registry";
import { startForegroundSync } from "@/lib/foreground-sync";
import { getRealtimeConfig } from "@/lib/realtime.functions";
import { createLiveSync } from "@/lib/live-sync";

export function BackgroundSync() {
  useEffect(() => {
    const stopForegroundSync = startForegroundSync(refreshDocuments);
    const live = createLiveSync(refreshDocuments);
    let stopped = false;
    let pusher: Pusher | undefined;
    let connecting = false;
    const connect = () => {
      if (stopped || pusher || connecting || !navigator.onLine) return;
      connecting = true;
      void getRealtimeConfig().then(config => {
        if (stopped || !config.enabled || !config.key || !config.cluster) return;
        pusher = new Pusher(config.key, { cluster: config.cluster, forceTLS: true });
        const channel = pusher.subscribe(config.channel);
        channel.bind("document-changed", live.changed);
        // Initial subscription and every re-subscribe catch missed events.
        channel.bind("pusher:subscription_succeeded", live.reconnect);
      }).catch(() => { /* Reopen/reconnect retries setup; manual sync still works. */ })
        .finally(() => { connecting = false; });
    };
    const visible = () => { if (!document.hidden) connect(); };
    connect();
    window.addEventListener("online", connect);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      stopForegroundSync();
      live.stop();
      window.removeEventListener("online", connect);
      document.removeEventListener("visibilitychange", visible);
      pusher?.disconnect();
    };
  }, []);
  return null;
}
