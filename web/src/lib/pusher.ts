import Pusher from "pusher";
import { withRealtimeRecipients } from "./auth-v2.server";
import { encryptedOnly } from "./encrypted-mode.server";
import { syntheticEnvironment } from "./synthetic-environment.server";
import { DOCUMENT_PATHS } from "./storage-protocol";

export const PUBLIC_DOCUMENT_CHANNEL = "spend";
export const PRIVATE_DOCUMENT_CHANNEL = "presence-life-documents";

export function realtimeDeviceChannel(principal: string) {
  return `${PRIVATE_DOCUMENT_CHANNEL}-${principal}`;
}

export function documentChannel() {
  return process.env.LIFE_PUSHER_PRIVATE === "1" ? PRIVATE_DOCUMENT_CHANNEL : PUBLIC_DOCUMENT_CHANNEL;
}

export function isDocumentSignal(event: string, payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const fields = Object.keys(payload);
  if (event === "refresh-balance") return fields.length === 0;
  if (event !== "document-changed" || fields.length !== 2) return false;
  const { pathname, operationId } = payload as Record<string, unknown>;
  return typeof pathname === "string" && DOCUMENT_PATHS.has(pathname) &&
    typeof operationId === "string" && /^[a-zA-Z0-9_-]{16,100}$/.test(operationId);
}

/** Trim and drop wrapping quotes so `.env` / Vercel values like `"ap4"` still work. */
export function sanitizeEnvValue(raw: string | undefined | null): string {
  if (!raw) return "";
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function env(...names: string[]): string {
  for (const name of names) {
    const value = sanitizeEnvValue(process.env[name]);
    if (value) return value;
  }
  return "";
}

export function pusherAppKey(): string {
  return env("PUSHER_KEY", "PUSHER_APP_KEY", "key");
}

export function pusherCluster(): string {
  return env("PUSHER_CLUSTER", "cluster");
}

function pusherAppId(): string {
  return env("PUSHER_APP_ID", "PUSHER_APPID", "app_id");
}

function pusherSecret(): string {
  return env("PUSHER_SECRET", "PUSHER_APP_SECRET", "secret");
}

export function isPusherConfigured(): boolean {
  const synthetic = syntheticEnvironment();
  if (synthetic && !synthetic.realtime) return false;
  return Boolean(
    pusherAppId() && pusherAppKey() && pusherSecret() && pusherCluster(),
  );
}

let client: Pusher | null = null;

function getClient(): Pusher | null {
  if (!isPusherConfigured()) return null;
  if (client) return client;
  client = new Pusher({
    appId: pusherAppId(),
    key: pusherAppKey(),
    secret: pusherSecret(),
    cluster: pusherCluster(),
    useTLS: true,
    timeout: 5000,
  });
  return client;
}

export function signDocumentSubscription(socketId: string, channel: string) {
  return getClient()?.authorizeChannel(socketId, channel) ?? null;
}

export function signRealtimeUser(socketId: string, principal: string) {
  return getClient()?.authenticateUser(socketId, { id: principal }) ?? null;
}

export async function triggerPusher(
  channel: string,
  event: string,
  payload: unknown,
): Promise<boolean> {
  if ((channel === PUBLIC_DOCUMENT_CHANNEL || channel === PRIVATE_DOCUMENT_CHANNEL) && !isDocumentSignal(event, payload)) {
    throw new Error("Document channels accept only synchronization signals");
  }
  const pusher = getClient();
  if (!pusher) return false;
  if (channel === PRIVATE_DOCUMENT_CHANNEL) {
    return withRealtimeRecipients(async principals => {
      for (let start = 0; start < principals.length; start += 100) {
        await pusher.trigger(principals.slice(start, start + 100).map(realtimeDeviceChannel), event, payload);
      }
    });
  }
  await pusher.trigger(channel, event, payload);
  return true;
}

// This path is deliberately absent from DOCUMENT_PATHS. The legacy document
// APIs must never gain write access to the encrypted history.
export async function publishShadowChange(operationId: string) {
  if ((!syntheticEnvironment()?.realtime && !encryptedOnly()) || documentChannel() !== PRIVATE_DOCUMENT_CHANNEL ||
      !/^[A-Za-z0-9_-]{16,100}$/u.test(operationId)) return false;
  const pusher = getClient();
  if (!pusher) return false;
  return withRealtimeRecipients(async principals => {
    for (let start = 0; start < principals.length; start += 100) {
      await pusher.trigger(principals.slice(start, start + 100).map(realtimeDeviceChannel), "document-changed", {
        pathname: "vault/shadow.json", operationId,
      });
    }
  });
}
