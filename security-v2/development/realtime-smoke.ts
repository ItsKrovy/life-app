// Separate, disposable realtime authority only. No bank fixtures or external
// HTTP requests. The only external socket is the selected test app's WSS URL.
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { get } from "node:https";
import { chromium, type Page } from "playwright";
import { rejectInheritedCredentials } from "./isolation.ts";
import { readTestPusherApp } from "./realtime-acceptance.ts";

declare global {
  interface Window { disconnectTest(): number }
}

rejectInheritedCredentials(process.env);
const [, , name, config, productionId, productionCluster] = process.argv;
if (!/^signal-[a-z0-9-]{8,23}$/u.test(name ?? "") || !config || !/^[1-9]\d*$/u.test(productionId ?? "") ||
    !/^[a-z][a-z0-9]{0,12}$/u.test(productionCluster ?? "")) throw new Error("Expected a disposable realtime pilot and separation checks");
const test = await readTestPusherApp(config);
if (test.appId === productionId || test.cluster === productionCluster) throw new Error("Refusing production Pusher settings");
const app = "https://localhost:8791";
const api = app + "/api/security-v2/";
const state = new URL("../.staging/realtime-https-pilots/" + name + "/", import.meta.url);
for (const file of ["", "test-login.json", "localhost.pem"]) {
  const info = await lstat(new URL(file, state));
  if (info.uid !== process.getuid?.() || (file ? !info.isFile() : !info.isDirectory()) ||
      (info.mode & (file === "localhost.pem" ? 0o022 : 0o077))) throw new Error("Unexpected realtime state");
}
const fixture = JSON.parse(await readFile(new URL("test-login.json", state), "utf8"));
const ca = await readFile(new URL("localhost.pem", state));
const pin = await new Promise<string>((resolve, reject) => {
  get(app + "/api", { ca, signal: AbortSignal.timeout(30_000) }, response => {
    const cert = new X509Certificate((response.socket as import("node:tls").TLSSocket).getPeerCertificate().raw);
    let body = "";
    response.on("data", chunk => { body += chunk; });
    response.on("error", reject);
    response.on("end", () => {
      try {
        if (response.statusCode !== 200 || !/^[a-f0-9]{64}$/u.test(fixture.nonce) ||
            JSON.parse(body).syntheticId !== fixture.nonce) throw new Error();
        resolve(createHash("sha256").update(cert.publicKey.export({ type: "spki", format: "der" })).digest("base64"));
      } catch { reject(new Error("Unexpected realtime authority")); }
    });
  }).on("error", reject);
});
const browser = await chromium.launch({ args: ["--ignore-certificate-errors-spki-list=" + pin] });
async function request(page: Page, url: string, data?: object) {
  return page.evaluate(async ({ url, data }) => {
    const response = await fetch(url, { redirect: "error", cache: "no-store", ...(data && {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    }) });
    const result = await response.json();
    return { status: response.status, device: result.device, head: result.head, emptyVault: result.vault === null };
  }, { url, data });
}
const wait = async (predicate: () => boolean | Promise<boolean>) => {
  const end = Date.now() + 45_000;
  while (Date.now() < end) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("timeout");
};

async function signIn() {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => new URL(route.request().url()).origin === app ? route.continue() : route.abort());
  const state = { subscriptions: 0, closed: 0, offline: false, invalid: false, signals: new Set<string>(), writes: 0 };
  const socketURL = "wss://ws-" + test.cluster + ".pusher.com/app/" + test.key;
  await context.addInitScript(expected => {
    const Native = WebSocket;
    const sockets: WebSocket[] = [];
    Object.assign(window, { disconnectTest: () => {
      const active = sockets.filter(socket => socket.readyState === Native.OPEN);
      for (const socket of active) socket.close(1000, "test");
      return active.length;
    } });
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        const address = new URL(url);
        const local = address.origin === "wss://localhost:8791";
        if (!local && address.origin + address.pathname !== expected) throw new Error("Unexpected socket");
        super(url, protocols);
        if (!local) sockets.push(this);
      }
    };
  }, socketURL);
  await context.routeWebSocket(/^wss:\/\/ws-/, route => {
    if (state.offline || route.url().split("?")[0] !== socketURL) return route.close({ code: 1001 });
    route.connectToServer();
  });
  const portal = await context.newPage();
  phase = "portal navigation";
  await portal.goto(api + "portal", { timeout: 60_000 });
  phase = "test portal login";
  await portal.locator('#login input[name="password"]').fill(fixture.password);
  await portal.locator('#login input[name="key"]').fill(fixture.secretKey);
  await portal.locator("#submit").click();
  await portal.locator("#account").waitFor();
  const session = await request(portal, api + "me");
  assert.equal(session.status, 200);
  const { device } = session;
  const channel = "presence-life-documents-" + device;
  const hub = await context.newPage();
  hub.on("websocket", socket => {
    if (socket.url().split("?")[0] !== socketURL) return;
    socket.on("close", () => state.closed++);
    socket.on("framereceived", ({ payload }) => {
      try {
        const frame = JSON.parse(payload.toString());
        if (frame.event === "pusher_internal:subscription_succeeded" && frame.channel === channel) state.subscriptions++;
        if (frame.event !== "document-changed") return;
        const signal = JSON.parse(frame.data);
        if (frame.channel !== channel || Object.keys(signal).sort().join(",") !== "operationId,pathname" ||
            typeof signal.operationId !== "string") state.invalid = true;
        if (signal.pathname === "vault/shadow.json") state.signals.add(signal.operationId);
      } catch { state.invalid = true; }
    });
  });
  portal.on("request", request => {
    if (request.method() === "POST" && request.url() === api + "shadow") state.writes++;
  });
  phase = "hub navigation";
  await hub.goto(app + "/status/electric-heater-schedule", { timeout: 60_000 });
  phase = "private subscription";
  await wait(() => state.subscriptions > 0);
  return { state, portal, hub, device, channel };
}
async function unlock(page: Page, create = false) {
  await page.locator("#vault-tab").click();
  if (create) {
    await page.locator("#vault-generate").click();
    const code = await page.locator("#vault-generated:not(:empty)").innerText();
    await page.locator('#vault-create input[name="confirmation"]').fill(code);
    await page.locator('#vault-create input[name="password"]').fill(fixture.password);
    await page.locator('#vault-create input[name="key"]').fill(fixture.secretKey);
    await page.locator("#vault-create .primary").click();
  }
  await page.locator('#vault-unlock input[name="password"]').fill(fixture.password);
  await page.locator('#vault-unlock input[name="key"]').fill(fixture.secretKey);
  await page.locator("#vault-unlock .primary").click();
  await page.locator("#shadow-check").waitFor();
}
const revision = (page: Page) => page.evaluate(() => {
  const entry = Object.entries(localStorage).find(([key]) => key.startsWith("life:shadow-v1:") && key.endsWith(":snapshot"));
  return entry ? JSON.parse(entry[1]).revision : 0;
});
async function save(client: Awaited<ReturnType<typeof signIn>>, index: number) {
  await client.hub.evaluate(async n => {
    const path = "/src/modules/status/lib/store.ts";
    const { statusStore } = await import(path);
    await statusStore.pull();
    statusStore.set({ ...statusStore.get(), periods: [{ start: "20:0" + n, end: "22:00" }], updatedAt: new Date().toISOString() });
    await statusStore.push();
    if (statusStore.getStorage().status !== "synced") throw new Error("Schedule write failed");
  }, index);
  await client.portal.locator("#shadow-check").click();
  await wait(async () => await revision(client.portal) === index);
  const { head } = await request(client.portal, api + "shadow");
  assert.equal(head.revision, index);
  return head.operationId as string;
}
let phase = "subscriptions";
try {
  const first = await signIn();
  const control = await signIn();
  assert.ok(first.device && control.device && first.device !== control.device);
  assert.equal((await request(first.portal, app + "/api/realtime/authorize", { socket_id: "12.34", channel_name: control.channel })).status, 403);
  console.log("PASS two distinct private subscriptions and cross-device denial");
  phase = "disposable vault";
  assert.ok((await request(first.portal, api + "vault")).emptyVault);
  assert.ok((await request(first.portal, api + "shadow")).head === null);
  await unlock(first.portal, true);
  await unlock(control.portal);
  phase = "encrypted delivery";
  const initial = await save(first, 1);
  await wait(async () => control.state.signals.has(initial) && await revision(control.portal) === 1);
  assert.equal(control.state.writes, 0);
  console.log("PASS encrypted revision reached the second unlocked portal without an echo");
  phase = "missed event";
  const subscriptions = control.state.subscriptions;
  const closed = control.state.closed;
  control.state.offline = true;
  assert.ok(await control.hub.evaluate(() => window.disconnectTest()) > 0);
  await wait(() => control.state.closed > closed);
  const missed = await save(first, 2);
  await wait(() => first.state.signals.has(missed));
  assert.equal(await revision(control.portal), 1);
  control.state.offline = false;
  await wait(async () => control.state.subscriptions > subscriptions && await revision(control.portal) === 2);
  assert.equal(control.state.writes, 0);
  console.log("PASS missed revision recovered through resubscription and authenticated read");
  phase = "revocation";
  const connections = first.state.closed;
  assert.equal((await request(control.portal, api + "device/revoke", { device: first.device })).status, 200);
  await wait(() => first.state.closed > connections);
  assert.equal((await request(first.portal, api + "shadow")).status, 401);
  assert.equal((await request(first.portal, app + "/api/realtime/authorize", { socket_id: "12.34", channel_name: first.channel })).status, 401);
  const after = await save(control, 3);
  await wait(() => control.state.signals.has(after));
  assert.ok(!first.state.signals.has(after) && !first.state.invalid && !control.state.invalid);
  console.log("PASS revoked socket closed, stale reads and authorization denied, control received only minimal signals");
} catch (error) {
  console.error("Realtime acceptance failed during", phase, error instanceof Error ? [error.name, error.message === "timeout" ? "timeout" : error.stack?.match(/realtime-smoke.ts:\d+/)?.[0]] : "error");
  process.exitCode = 1;
} finally { await browser.close(); }
