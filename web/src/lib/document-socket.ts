import Pusher from "pusher-js";

class RealtimeError extends Error {
  constructor(public readonly status: number) { super("Realtime subscription was declined"); }
}

async function authorizeSocket(socketId: string, channelName?: string) {
  const response = await fetch("/api/realtime/authorize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ socket_id: socketId, channel_name: channelName }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new RealtimeError(response.status);
  return response.json();
}

type Config = { key: string; cluster: string; channel: string };
type Events = {
  changed(value: unknown): void;
  connected(): void;
  stopped(): boolean;
  rejected(status?: number): void;
};

export function openDocumentSocket(config: Config, events: Events, socketOnly = false) {
  const rejected = (error: unknown) => {
    if (!events.stopped()) events.rejected(error instanceof RealtimeError ? error.status : undefined);
  };
  const connection = new Pusher(config.key, {
    cluster: config.cluster, forceTLS: true,
    ...(socketOnly && { enabledTransports: ["ws" as const], disableStats: true }),
    userAuthentication: {
      customHandler: ({ socketId }, callback) => {
        void authorizeSocket(socketId).then(data => callback(null, data), error => {
          rejected(error);
          callback(error, null);
        });
      },
    },
    channelAuthorization: {
      customHandler: ({ socketId, channelName }, callback) => {
        void authorizeSocket(socketId, channelName).then(data => callback(null, data), error => {
          rejected(error);
          callback(error, null);
        });
      },
    },
  });
  let subscribed: string | undefined;
  const subscribe = (channelName: string) => {
    if (events.stopped() || subscribed === channelName) return;
    if (subscribed) connection.unsubscribe(subscribed);
    subscribed = channelName;
    const channel = connection.subscribe(channelName);
    channel.bind("document-changed", events.changed);
    channel.bind("pusher:subscription_succeeded", events.connected);
  };
  if (config.channel === "presence-life-documents") {
    connection.connection.bind("message", (event: { event: string }) => {
      if (event.event !== "pusher:signin_success") return;
      const principal = connection.user.user_data?.id;
      if (typeof principal === "string" && /^[0-9a-f-]{36}$/u.test(principal)) subscribe(`${config.channel}-${principal}`);
    });
    connection.signin();
  } else subscribe(config.channel);
  return connection;
}
