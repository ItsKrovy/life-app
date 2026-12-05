import {
  isPusherConfigured,
  documentChannel,
  pusherAppKey,
  pusherCluster,
  triggerPusher,
} from "@/lib/pusher";
export const SPEND_PUSHER_EVENT = "expense-added";
export const SPEND_PUSHER_REFRESH_EVENT = "refresh-balance";

export function realtimePublicConfig() {
  return {
    enabled: isPusherConfigured(),
    key: pusherAppKey() || null,
    cluster: pusherCluster() || null,
    channel: documentChannel(),
    event: SPEND_PUSHER_EVENT,
    refreshEvent: SPEND_PUSHER_REFRESH_EVENT,
  };
}

export async function publishRefreshBalance(): Promise<boolean> {
  try {
    const sent = await triggerPusher(
      documentChannel(),
      SPEND_PUSHER_REFRESH_EVENT,
      {},
    );
    if (!sent) console.error("Pusher refresh-balance failed");
    return sent;
  } catch (error) {
    console.error("Pusher refresh-balance failed", error);
    return false;
  }
}
