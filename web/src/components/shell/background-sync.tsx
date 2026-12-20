import { useEffect } from "react";
import type Pusher from "pusher-js";
import { openDocumentSocket } from "@/lib/document-socket";
import { refreshDocuments } from "@/lib/sync-registry";
import { startForegroundSync } from "@/lib/foreground-sync";
import { getRealtimeConfig } from "@/lib/realtime.functions";
import { createLiveSync } from "@/lib/live-sync";

export function BackgroundSync() {
  useEffect(() => {
    const stopForegroundSync = startForegroundSync(refreshDocuments);
    const live = createLiveSync(refreshDocuments);
    // Only the isolated hub can relay this private invalidation to an
    // unlocked issuer tab. No key, document or credential crosses tabs.
    const pilot = location.origin === "https://localhost:8791" && typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("life-shadow-v1") : undefined;
    const shadow = pilot && createLiveSync(async () => pilot.postMessage("refresh"), new Set(["vault/shadow.json"]));
    let stopped = false;
    let pusher: Pusher | undefined;
    let connecting = false;
    let retryAuthorization = false;
    const connect = () => {
      if (stopped || pusher || connecting || !navigator.onLine) return;
      connecting = true;
      void getRealtimeConfig().then(config => {
        if (stopped || !config.enabled || !config.key || !config.cluster) return;
        const privatePilot = shadow && config.channel === "presence-life-documents" ? shadow : undefined;
        pusher = openDocumentSocket({ key: config.key, cluster: config.cluster, channel: config.channel }, {
          changed(value) { live.changed(value); privatePilot?.changed(value); },
          connected() { retryAuthorization = false; live.reconnect(); privatePilot?.reconnect(); },
          rejected() { retryAuthorization = true; },
          stopped: () => stopped,
        });
      }).catch(() => { /* Reopen/reconnect retries setup; manual sync still works. */ })
        .finally(() => { connecting = false; });
    };
    const visible = () => { if (!document.hidden) connect(); };
    const renewed = () => {
      if (!retryAuthorization) return;
      retryAuthorization = false;
      pusher?.disconnect();
      pusher = undefined;
      connect();
    };
    connect();
    window.addEventListener("online", connect);
    window.addEventListener("life-v2-session-renewed", renewed);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      stopForegroundSync();
      live.stop();
      shadow?.stop();
      pilot?.close();
      window.removeEventListener("online", connect);
      window.removeEventListener("life-v2-session-renewed", renewed);
      document.removeEventListener("visibilitychange", visible);
      pusher?.disconnect();
    };
  }, []);
  return null;
}
