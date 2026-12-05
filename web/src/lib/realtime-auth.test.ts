import assert from "node:assert/strict";
import { test } from "node:test";
import { PRIVATE_DOCUMENT_CHANNEL } from "./pusher";
import { authorizeRealtime } from "./realtime-auth.server";

const endpoint = "https://life.example/api/realtime/authorize";
const channel = PRIVATE_DOCUMENT_CHANNEL;
const socket = "123.456";
const signature = "fixture:" + "a".repeat(64);
const subscription = { channel_name: channel, socket_id: socket };

test("only an authorized client may sign the configured private document channel", async () => {
  const signatures: string[] = [];
  const settings = {
    channel: (): typeof channel => channel,
    web: async (request: Request) => request.headers.has("cookie") ? "allowed" as const : "denied" as const,
    device: async (request: Request) =>
      request.headers.get("authorization") === "Bearer active" ? "allowed" as const : "denied" as const,
    sign: (socketId: string) => {
      signatures.push(socketId);
      return { auth: signature };
    },
  };
  const post = (headers: Record<string, string>, body: unknown = subscription) => new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const browser = { origin: "https://life.example", cookie: "session=fixture" };
  assert.equal((await authorizeRealtime(post({ ...browser, origin: "https://other.example" }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post({}), settings)).status, 401);
  assert.equal((await authorizeRealtime(post({ authorization: "Bearer revoked" }), settings)).status, 401);
  const active = { authorization: "Bearer active" };
  assert.equal((await authorizeRealtime(post(active, { ...subscription, channel_name: "spend" }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post(active, { ...subscription, socket_id: "wrong" }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post(active, { extra: "x".repeat(256) }), settings)).status, 413);
  assert.deepEqual(signatures, []);
  for (const headers of [browser, active]) {
    const result = await authorizeRealtime(post(headers), settings);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await result.json(), { auth: signature });
  }
  assert.deepEqual(signatures, [socket, socket]);
});
