import { useEffect } from "react";
import Pusher from "pusher-js";
import { refreshDocuments } from "@/lib/sync-registry";
import { startForegroundSync } from "@/lib/foreground-sync";
import { getRealtimeConfig } from "@/lib/realtime.functions";
import { createLiveSync } from "@/lib/live-sync";

async function authorizeSocket(socketId: string, channelName?: string) {
  const response = await fetch("/api/realtime/authorize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ socket_id: socketId, channel_name: channelName }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("Realtime subscription was declined");
  return response.json();
}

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
        pusher = new Pusher(config.key, {
          cluster: config.cluster,
          forceTLS: true,
          userAuthentication: {
            customHandler: ({ socketId }, callback) => {
              void authorizeSocket(socketId).then(data => callback(null, data), error => {
                retryAuthorization = true;
                callback(error, null);
              });
            },
          },
          channelAuthorization: {
            customHandler: ({ socketId, channelName }, callback) => {
              void authorizeSocket(socketId, channelName).then(data => callback(null, data), error => {
                retryAuthorization = true;
                callback(error, null);
              });
            },
          },
        });
        const connection = pusher;
        let subscribed: string | undefined;
        const subscribe = (channelName: string) => {
          if (stopped || subscribed === channelName) return;
          if (subscribed) connection.unsubscribe(subscribed);
          subscribed = channelName;
          const channel = connection.subscribe(channelName);
          channel.bind("document-changed", live.changed);
          const privatePilot = shadow && config.channel === "presence-life-documents";
          if (privatePilot) channel.bind("document-changed", shadow.changed);
          // Initial subscription and every re-subscribe catch missed events.
          channel.bind("pusher:subscription_succeeded", () => {
            retryAuthorization = false;
            live.reconnect();
            if (privatePilot) shadow.reconnect();
          });
        };
        if (config.channel === "presence-life-documents") {
          connection.connection.bind("message", (event: { event: string }) => {
            if (event.event !== "pusher:signin_success") return;
            const principal = connection.user.user_data?.id;
            if (typeof principal === "string" && /^[0-9a-f-]{36}$/u.test(principal)) {
              subscribe(`${config.channel}-${principal}`);
            }
          });
          connection.signin();
        } else {
          subscribe(config.channel);
        }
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
