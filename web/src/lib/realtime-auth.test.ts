import assert from "node:assert/strict";
import { test } from "node:test";
import { PRIVATE_DOCUMENT_CHANNEL, realtimeDeviceChannel } from "./pusher";
import { authorizeRealtime } from "./realtime-auth.server";

const endpoint = "https://life.example/api/realtime/authorize";
const channel = PRIVATE_DOCUMENT_CHANNEL;
const socket = "123.456";
const signature = "fixture:" + "a".repeat(64);
const principal = "fb5fe5de-af28-4274-8116-ac2c5e7f50a8";
const subscription = { channel_name: realtimeDeviceChannel(principal), socket_id: socket };

test("only an authorized client may sign the configured private document channel", async () => {
  const signatures: string[] = [];
  const settings = {
    channel: (): typeof channel => channel,
    sameOrigin: (request: Request) => request.headers.get("origin") === new URL(endpoint).origin,
    authorize: async (request: Request, browser: boolean) =>
      (browser ? request.headers.has("cookie") : request.headers.get("authorization") === "Bearer active") ? principal : "denied",
    sign: (socketId: string) => {
      signatures.push(socketId);
      return { auth: signature };
    },
    signUser: (socketId: string, id: string) => {
      signatures.push(`${socketId}:${id}`);
      return { auth: signature, user_data: JSON.stringify({ id }) };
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
  assert.equal((await authorizeRealtime(post({ authorization: "Bearer revoked" }, { socket_id: socket }), settings)).status, 401);
  const active = { authorization: "Bearer active" };
  assert.equal((await authorizeRealtime(post(active, { ...subscription, channel_name: "spend" }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post(active, { ...subscription, channel_name: realtimeDeviceChannel("other-device") }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post(active, { ...subscription, socket_id: "wrong" }), settings)).status, 403);
  assert.equal((await authorizeRealtime(post(active, { extra: "x".repeat(256) }), settings)).status, 413);
  assert.deepEqual(signatures, []);
  for (const headers of [browser, active]) {
    const result = await authorizeRealtime(post(headers), settings);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await result.json(), { auth: signature });
  }
  const signedIn = await authorizeRealtime(post(active, { socket_id: socket }), settings);
  assert.equal(signedIn.status, 200);
  assert.deepEqual(await signedIn.json(), { auth: signature, user_data: JSON.stringify({ id: principal }) });
  assert.deepEqual(signatures, [socket, socket, `${socket}:${principal}`]);
});
