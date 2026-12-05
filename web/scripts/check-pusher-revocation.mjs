import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import Pusher from "pusher";
import { createPusherDisconnect } from "../../security-v2/production/realtime-revocation.ts";

const timeout = 12_000;
const subscriptionSucceeded = "pusher_internal:subscription_succeeded";

async function configuration(file, productionAppId) {
  if (!file || !/^[1-9]\d*$/.test(productionAppId ?? "")) {
    throw new Error("Supply an owner-only test app JSON file and the production app ID as separate arguments");
  }
  const input = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await input.stat();
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0 || info.size > 4096) {
      throw new Error("Expected an owner-only Pusher test app JSON file");
    }
    const { appId, key, secret, cluster } = JSON.parse(await input.readFile("utf8"));
    if (typeof appId !== "string" || !/^[1-9]\d*$/.test(appId) || appId === productionAppId ||
      typeof key !== "string" || !/^[a-z0-9]+$/i.test(key) ||
      typeof secret !== "string" || !/^[a-z0-9]+$/i.test(secret) ||
      typeof cluster !== "string" || !/^[a-z][a-z0-9-]*$/i.test(cluster)) {
      throw new Error("Expected credentials for a distinct Pusher Channels app");
    }
    return { appId, key, secret, cluster };
  } finally {
    await input.close();
  }
}

function connect(config) {
  const url = new URL(`wss://ws-${config.cluster}.pusher.com/app/${config.key}`);
  url.search = new URLSearchParams({ protocol: "7", client: "js", version: "8.4.0" });
  const socket = new WebSocket(url);
  const frames = new EventTarget();
  let outcome = null;
  const send = (event, data) => socket.send(JSON.stringify({ event, data }));
  socket.addEventListener("message", ({ data }) => {
    try {
      const message = JSON.parse(data);
      if (typeof message.data === "string") message.data = JSON.parse(message.data);
      if (message.event === "pusher:ping") send("pusher:pong", {});
      frames.dispatchEvent(new CustomEvent("frame", { detail: message }));
    } catch {
      frames.dispatchEvent(new CustomEvent("frame", { detail: { event: "socket_error" } }));
    }
  });
  socket.addEventListener("close", () => {
    outcome = "closed";
    frames.dispatchEvent(new CustomEvent("frame", { detail: { event: "closed" } }));
  });
  socket.addEventListener("error", () => {
    frames.dispatchEvent(new CustomEvent("frame", { detail: { event: "socket_error" } }));
  });
  const next = (event, channel) => new Promise((resolve, reject) => {
    if (outcome) {
      if (outcome === event) resolve({ event });
      else reject(new Error(`Socket stopped before ${event}`));
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => finish(reject, new Error(`Timed out waiting for ${event}`)), timeout);
    function finish(callback, value) {
      clearTimeout(timer);
      controller.abort();
      callback(value);
    }
    frames.addEventListener("frame", ({ detail }) => {
      if (detail.event === event && (channel === undefined || detail.channel === channel)) finish(resolve, detail);
      else if (detail.event === "closed" || detail.event === "socket_error" || (detail.event === "pusher:error" && event !== "closed")) {
        finish(reject, new Error(`Socket stopped before ${event}`));
      }
    }, { signal: controller.signal });
  });
  return {
    connected: next("pusher:connection_established"),
    send,
    next,
    close: () => socket.close(),
  };
}

async function check(config, recordStep) {
  const pusher = new Pusher({ ...config, useTLS: true, timeout });
  const terminate = createPusherDisconnect({
    LIFE_ISSUER_PUSHER_APP_ID: config.appId,
    LIFE_ISSUER_PUSHER_KEY: config.key,
    LIFE_ISSUER_PUSHER_SECRET: config.secret,
    LIFE_ISSUER_PUSHER_CLUSTER: config.cluster,
  });
  assert.ok(terminate);
  const channelPrefix = `presence-life-revocation-${randomUUID()}`;
  const channelFor = device => `${channelPrefix}-${device}`;
  const first = randomUUID();
  const second = randomUUID();
  const active = new Set([first, second]);
  const sockets = [];
  function sign(device, socketId) {
    if (!active.has(device)) throw new Error("Grant was revoked");
    return pusher.authenticateUser(socketId, { id: device });
  }
  async function subscribe(device) {
    const socket = connect(config);
    sockets.push(socket);
    const connected = await socket.connected;
    const id = connected.data.socket_id;
    const signIn = sign(device, id);
    const signedIn = socket.next("pusher:signin_success");
    socket.send("pusher:signin", signIn);
    await signedIn;
    const channel = channelFor(device);
    const subscribed = socket.next(subscriptionSucceeded, channel);
    socket.send("pusher:subscribe", { channel, ...pusher.authorizeChannel(id, channel) });
    await subscribed;
    return socket;
  }
  const signal = () => ({ pathname: "fasting/data.json", operationId: randomUUID() });
  const publish = value => pusher.trigger(Array.from(active, channelFor), "document-changed", value);
  try {
    recordStep("connect, sign in, and subscribe two test sessions");
    const [revoked, survivor] = await Promise.all([subscribe(first), subscribe(second)]);
    recordStep("deliver the initial fictional invalidation");
    const initial = signal();
    const [, original, retained] = await Promise.all([
      Promise.resolve().then(() => publish(initial)),
      revoked.next("document-changed", channelFor(first)),
      survivor.next("document-changed", channelFor(second)),
    ]);
    assert.deepEqual(original.data, initial);
    assert.deepEqual(retained.data, initial);

    active.delete(first);
    recordStep("terminate the revoked test session");
    await Promise.all([
      Promise.resolve().then(() => terminate(first)),
      revoked.next("closed"),
    ]);
    console.log("PASS revoked provider connection closed");

    recordStep("verify the channel requires user sign-in");
    const retry = connect(config);
    sockets.push(retry);
    const retryId = (await retry.connected).data.socket_id;
    assert.throws(() => sign(first, retryId), /Grant was revoked/);
    const rejected = retry.next("pusher:error");
    const channel = channelFor(first);
    retry.send("pusher:subscribe", { channel, ...pusher.authorizeChannel(retryId, channel) });
    await rejected;
    console.log("PASS channel subscription required provider user sign-in");

    recordStep("reconnect the surviving test session");
    const latest = signal();
    const [, survivingEvent] = await Promise.all([
      Promise.resolve().then(() => publish(latest)),
      survivor.next("document-changed", channelFor(second)),
    ]);
    assert.deepEqual(survivingEvent.data, latest);
    survivor.close();
    const missed = signal();
    await publish(missed);
    const reconnected = await subscribe(second);
    const afterReconnect = signal();
    const [, nextEvent] = await Promise.all([
      Promise.resolve().then(() => publish(afterReconnect)),
      reconnected.next("document-changed", channelFor(second)),
    ]);
    assert.deepEqual(nextEvent.data, afterReconnect);
    console.log("PASS surviving grant received events and reconnected to the test app");
  } finally {
    for (const socket of sockets) socket.close();
  }
}

let step = "verify the test app file and production separation";
try {
  await check(await configuration(process.argv[2], process.argv[3]), next => { step = next; });
} catch {
  // Provider and parser errors can contain signed URLs or inputs.
  console.error(`Pusher acceptance failed at step: ${step}`);
  process.exitCode = 1;
}
