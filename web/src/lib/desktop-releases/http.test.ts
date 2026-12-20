import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import test from "node:test";
import Pusher from "pusher";
import { handleEncryptedHub } from "../encrypted-hub.server";
import { authenticateReleaseRequest, notifyRelease } from "./http";

test("release webhook authenticates the exact body and rejects stale or modified requests", async () => {
  const secret = "fixture-secret-of-adequate-length";
  const timestamp = 1795555200;
  const body = JSON.stringify({ version: "0.1.7", runId: "12" });
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const request = (content = body) => new Request("https://example.test/api/releases/notify", {
    method: "POST", body: content,
    headers: { "x-life-release-timestamp": String(timestamp), "x-life-release-signature": signature },
  });
  assert.equal((await authenticateReleaseRequest(request(), secret, timestamp + 30))?.toString(), body);
  assert.equal(await authenticateReleaseRequest(request(), secret, timestamp + 301), null);
  assert.equal(await authenticateReleaseRequest(request(body + " "), secret, timestamp), null);
  await assert.rejects(authenticateReleaseRequest(request("x".repeat(1025)), secret, timestamp), /size limit/);
});

test("Android webhook checks direct release assets and sends a separate Google Play event", async t => {
  const secret = "fixture-secret-of-adequate-length";
  const previousEnv = process.env;
  process.env = {
    ...previousEnv, RELEASE_WEBHOOK_SECRET: secret,
    PUSHER_APP_ID: "1", PUSHER_KEY: "key", PUSHER_SECRET: "secret", PUSHER_CLUSTER: "ap4",
  };
  t.after(() => { process.env = previousEnv; });

  const release = { schema: 1, runId: "12", versionCode: 20001, versionName: "2.0.55", size: 100, sha256: "a".repeat(64) };
  let apkSize = 99;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://download.glpzghoo.space");
    if (url.pathname === "/android/latest.json") return Response.json(release);
    assert.equal(url.pathname, `/android/packages/20001/${release.sha256}/Life-2.0.55.apk`);
    assert.equal(options?.method, "HEAD");
    return new Response(null, { headers: { "content-length": String(apkSize) } });
  });
  const pusher = t.mock.method(Pusher.prototype, "trigger", async () => {});
  const send = (runId: string, platform = "android", versionCode = 20001, handler = notifyRelease) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ platform, runId, versionCode });
    const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
    return handler(new Request("https://example.test/api/releases/notify", {
      method: "POST", body,
      headers: { "x-life-release-timestamp": String(timestamp), "x-life-release-signature": signature },
    }));
  };

  assert.equal((await send("11")).status, 409);
  assert.equal((await send("12")).status, 503);
  assert.equal(pusher.mock.callCount(), 0);
  apkSize = 100;
  assert.equal((await send("12")).status, 200);
  assert.deepEqual(pusher.mock.calls[0]?.arguments, ["android-updates", "android-update-available", { versionCode: 20001 }]);

  assert.equal((await send("13", "android-play", 0)).status, 400);
  assert.equal((await send("13", "android-play", 20002)).status, 200);
  assert.deepEqual(pusher.mock.calls[1]?.arguments, ["android-updates", "android-play-update-available", { versionCode: 20002 }]);
  assert.equal((await send("12", "android", 20001, handleEncryptedHub)).status, 200);
  assert.equal((await send("13", "android-play", 20002, handleEncryptedHub)).status, 200);
  assert.deepEqual(pusher.mock.calls[2]?.arguments, pusher.mock.calls[0]?.arguments);
  assert.deepEqual(pusher.mock.calls[3]?.arguments, pusher.mock.calls[1]?.arguments);
});
