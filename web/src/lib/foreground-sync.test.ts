import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { startForegroundSync } from "./foreground-sync";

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

test("opening and returning from a hidden app refresh once", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  browser.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 1);
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 1);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 2);
});

test("idle time, focus, reconnect, and realtime events do not refresh", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  mock.timers.tick(100); await tick();
  for (let i = 0; i < 30; i++) {
    browser.dispatchEvent(new Event("focus"));
    browser.dispatchEvent(new Event("online"));
    browser.dispatchEvent(new Event("document-changed"));
    mock.timers.tick(1_000); await tick();
  }
  assert.equal(calls, 1);
});

test("offline opens remain idle on reconnect until reopened", async () => {
  let calls = 0;
  network.onLine = false;
  stop = startForegroundSync(async () => { calls++; });
  network.onLine = true;
  browser.dispatchEvent(new Event("online"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 0);
  browser.dispatchEvent(new Event("pageshow"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 1);
});

test("a pending refresh coalesces reopen events and never queues an extra pass", async () => {
  let finish!: () => void;
  let calls = 0;
  const response = new Promise<void>(resolve => { finish = resolve; });
  stop = startForegroundSync(async () => { calls++; await response; });
  mock.timers.tick(100); await tick();
  browser.dispatchEvent(new Event("pageshow"));
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 1);
  finish(); await tick();
  mock.timers.tick(30_000); await tick();
  assert.equal(calls, 1);
});

test("refresh rechecks connectivity and visibility before making a request", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; });
  network.onLine = false;
  mock.timers.tick(100); await tick();
  assert.equal(calls, 0);
  network.onLine = true;
  browser.dispatchEvent(new Event("pageshow"));
  page.visibilityState = "hidden";
  mock.timers.tick(100); await tick();
  assert.equal(calls, 0);
});

test("failed refreshes stay idle and cleanup removes listeners", async () => {
  let calls = 0;
  stop = startForegroundSync(async () => { calls++; throw new Error("unavailable"); });
  mock.timers.tick(100); await tick();
  mock.timers.tick(30_000); await tick();
  assert.equal(calls, 1);
  browser.dispatchEvent(new Event("pageshow"));
  stop();
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(100); await tick();
  assert.equal(calls, 1);
});
