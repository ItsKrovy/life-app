import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { startForegroundSync } from "./foreground-sync";
import { requestSync } from "./sync-registry";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const originals = ["window", "document", "navigator"].map((key) =>
  [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let browser: EventTarget;
let page: EventTarget & { visibilityState: string };
let network: { onLine: boolean };
let stop: (() => void) | undefined;

beforeEach(() => {
  browser = new EventTarget();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  network = { onLine: true };
  for (const [key, value] of [["window", browser], ["document", page], ["navigator", network]]) {
    Object.defineProperty(globalThis, key as string, { configurable: true, value });
  }
  mock.timers.enable({ apis: ["setTimeout"] });
});

afterEach(() => {
  stop?.();
  stop = undefined;
  mock.timers.reset();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("opening fetches promptly and coalesces focus, visibility, and pageshow events", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  browser.dispatchEvent(new Event("focus"));
  browser.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);

  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);

  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("focus"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2, "returning to the app refreshes without waiting for a quarter-hour");

  browser.dispatchEvent(new Event("pageshow"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 3, "restoring a page from browser history refreshes it");
});

test("offline opens wait for reconnect and hidden pages wait until visible", async () => {
  let calls = 0;
  network.onLine = false;
  stop = startForegroundSync(async () => { calls++; });
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 0);

  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);

  page.visibilityState = "hidden";
  browser.dispatchEvent(new Event("online"));
  browser.dispatchEvent(new Event("focus"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);

  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);
});

test("a pending refresh prevents duplicate requests from foreground events", async () => {
  let finish!: () => void;
  let calls = 0;
  const response = new Promise<void>((resolve) => { finish = resolve; });
  stop = startForegroundSync(async () => { calls++; await response; });
  mock.timers.tick(100);
  await tick();
  browser.dispatchEvent(new Event("focus"));
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);
  finish();
  await tick();
  browser.dispatchEvent(new Event("focus"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);
});

test("refresh rechecks connectivity and visibility before making a request", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  network.onLine = false;
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 0);
  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  page.visibilityState = "hidden";
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 0);
});

test("failed refreshes can retry and cleanup cancels timers and listeners", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; throw new Error("unavailable"); });
  mock.timers.tick(100);
  await tick();
  browser.dispatchEvent(new Event("focus"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);

  browser.dispatchEvent(new Event("focus"));
  stop();
  browser.dispatchEvent(new Event("focus"));
  browser.dispatchEvent(new Event("online"));
  browser.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("visibilitychange"));
  requestSync();
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);
});

test("actions sync promptly and a burst shares one refresh", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  mock.timers.tick(100);
  await tick();
  requestSync();
  requestSync();
  requestSync();
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2, "coalesced actions do not leave an extra follow-up timer");
});

test("an action during a refresh queues one follow-up pass", async () => {
  let finish!: () => void;
  let calls = 0;
  const response = new Promise<void>(resolve => { finish = resolve; });
  stop = startForegroundSync(async () => { if (++calls === 1) await response; });
  mock.timers.tick(100);
  await tick();
  requestSync();
  requestSync();
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);
  finish();
  await tick();
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 2);
});

test("offline actions sync after reconnect", async () => {
  let calls = 0;
  network.onLine = false;
  stop = startForegroundSync(async () => { calls++; });
  requestSync();
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 0);
  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  mock.timers.tick(100);
  await tick();
  assert.equal(calls, 1);
});
