import assert from "node:assert/strict";
import { afterEach, beforeEach, test, mock } from "node:test";
import { createStore, type ModuleStoreConfig, type StoreTransport } from "./module-store-core";
import { mergeById, pickScalar, type MergeArgs } from "./merge";
import { createDefaultSettings, normalizePlannerSettings, type PlannerSettings } from "../modules/savings/lib/defaults";
import { mergePlannerSettings } from "../modules/savings/lib/merge";
import { createDefaultAppData, type AppData } from "../modules/spend/types";
import { normalizeAppData } from "../modules/spend/lib/appData";
import { mergeAppData } from "../modules/spend/lib/merge";
import { addExpense } from "../modules/spend/lib/apply-expense";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
type Doc = { revision: number; rows: { id: string }[] };
const doc = (revision: number, ...ids: string[]): Doc => ({ revision, rows: ids.map((id) => ({ id })) });
function merge({ base, local, remote }: MergeArgs<Doc>): Doc {
  return {
    revision: pickScalar(base?.revision, local.revision, remote.revision, "local"),
    rows: mergeById(base?.rows, local.rows, remote.rows, "local"),
  };
}
let disk: Map<string, string>;
const originals = ["window", "localStorage", "navigator"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
beforeEach(() => {
  disk = new Map();
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
    removeItem: (key: string) => disk.delete(key),
  } });
  mock.timers.enable({ apis: ["setTimeout"] });
});
afterEach(() => {
  mock.timers.reset();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
function harness<T = Doc>(options?: { initial?: T; config?: Partial<ModuleStoreConfig<T>> }) {
  const initial = options?.initial ?? doc(0) as T;
  let remote: { data: T; updatedAt: string } | null = { data: clone(initial), updatedAt: "r0" };
  let count = 0;
  const writes: T[] = [];
  const transport: StoreTransport<T> = {
    status: async () => ({ configured: true, connected: true }),
    load: async () => ({ ok: true, envelope: clone(remote) }),
    save: async (value) => {
      writes.push(clone(value));
      remote = { data: clone(value), updatedAt: `r${++count}` };
      return { ok: true, updatedAt: remote.updatedAt };
    },
  };
  const config: ModuleStoreConfig<T> = {
    id: "test", localKey: "test", blobPath: "test/data.json",
    defaultValue: () => clone(initial), normalize: (raw) => raw as T,
    merge: merge as unknown as (args: MergeArgs<T>) => T,
    ...options?.config,
  };
  const makeStore = () => createStore(config, transport, () => {}, () => true);
  return { store: makeStore(), makeStore, transport, writes,
    setRemote: (data: T | null, time = "remote") => { remote = data === null ? null : { data, updatedAt: time }; },
  };
}

test("revision 10 acknowledgement leaves revision 11 dirty and persists the exact base", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(10, "a"));
  const response = deferred<{ ok: true; updatedAt: string }>();
  let sent!: Doc;
  h.transport.save = async (value) => { sent = value; return response.promise; };
  const save = h.store.push();
  await tick();
  h.store.set(doc(11, "a", "b"));
  assert.deepEqual(sent, doc(10, "a"));
  response.resolve({ ok: true, updatedAt: "r10" });
  await save;
  assert.deepEqual(JSON.parse(disk.get("test:base")!), doc(10, "a"));
  assert.deepEqual(h.store.get(), doc(11, "a", "b"));
  assert.equal(h.store.getStorage().status, "local-only");
  assert.deepEqual(h.makeStore().get(), doc(11, "a", "b"));
});

test("queued writes and refresh run after acknowledgement and save latest edits", async () => {
  const h = harness();
  await h.store.hydrate();
  const response = deferred<void>();
  const normalSave = h.transport.save;
  let calls = 0;
  h.transport.save = async (value) => {
    if (++calls === 1) await response.promise;
    return normalSave(value);
  };
  h.store.set(doc(10, "a"));
  const first = h.store.push();
  await tick();
  const refresh = h.store.refresh();
  h.store.set(doc(11, "a", "b"));
  const second = h.store.push();
  h.store.set(doc(12, "b", "c"));
  await tick();
  assert.equal(calls, 1);
  response.resolve();
  await Promise.all([first, refresh, second]);
  assert.deepEqual(h.store.get(), doc(12, "b", "c"));
  assert.deepEqual(JSON.parse(disk.get("test:base")!), doc(12, "b", "c"));
  assert.equal(h.store.getStorage().status, "synced");
});

test("edits during pre-save load are merged from the current cache", async () => {
  const h = harness();
  await h.store.hydrate();
  const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
  h.transport.load = () => read.promise;
  h.store.set(doc(1, "a"));
  const save = h.store.push();
  await tick();
  h.store.set(doc(2, "a", "b"));
  read.resolve({ ok: true, envelope: { data: doc(0, "remote"), updatedAt: "remote" } });
  await save;
  assert.deepEqual(h.writes[0], doc(2, "remote", "a", "b"));
});

for (const empty of [false, true]) {
  test(`first hydration preserves in-flight edits with ${empty ? "empty" : "populated"} cloud`, async () => {
    const h = harness();
    const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
    h.transport.load = () => read.promise;
    const hydration = h.store.hydrate();
    await tick();
    h.store.set(doc(1, "local"));
    read.resolve({ ok: true, envelope: empty ? null : { data: doc(0, "remote"), updatedAt: "remote" } });
    await hydration;
    assert.ok(h.store.get().rows.some((row) => row.id === "local"));
    assert.deepEqual(h.writes, []);
    mock.timers.tick(500); await tick();
    assert.deepEqual(h.writes.at(-1), h.store.get());
  });
}

test("canonical server content becomes the base and rebases newer local edits", async () => {
  const h = harness();
  await h.store.hydrate();
  const response = deferred<{ ok: true; updatedAt: string; value: Doc }>();
  h.transport.save = () => response.promise;
  h.store.set(doc(10, "a"));
  const save = h.store.push();
  await tick();
  h.store.set(doc(11, "a", "b"));
  response.resolve({ ok: true, updatedAt: "r10", value: doc(10, "server", "a") });
  await save;
  assert.deepEqual(JSON.parse(disk.get("test:base")!), doc(10, "server", "a"));
  assert.deepEqual(h.store.get(), doc(11, "server", "a", "b"));
  assert.equal(h.store.getStorage().status, "local-only");
});

test("failure remains dirty after reload and retry does not duplicate rows", async () => {
  const h = harness();
  await h.store.hydrate();
  const saveNormally = h.transport.save;
  h.transport.save = async () => ({ ok: false, error: "unavailable" });
  h.store.set(doc(1, "a"));
  await assert.rejects(h.store.push(), /unavailable/);
  assert.equal(h.store.getStorage().status, "error");
  assert.deepEqual(JSON.parse(disk.get("test:base")!), doc(0));
  h.transport.save = saveNormally;
  const reloaded = h.makeStore();
  await reloaded.hydrate();
  assert.deepEqual(reloaded.get(), doc(1, "a"));
  assert.equal(reloaded.getStorage().status, "synced");
});

test("Savings merge retries and a lost acknowledgement do not double balance deltas", async () => {
  const initial = { ...createDefaultSettings(), balance: 100, depositHistory: [] };
  const h = harness<PlannerSettings>({ initial, config: { merge: mergePlannerSettings, normalize: normalizePlannerSettings } });
  await h.store.hydrate();
  h.store.set({ ...initial, balance: 110 });
  h.setRemote({ ...initial, balance: 120 });
  const normalSave = h.transport.save;
  h.transport.save = async () => ({ ok: false, error: "unavailable" });
  await assert.rejects(h.store.push());
  assert.equal(h.store.get().balance, 130);
  await assert.rejects(h.store.push());
  assert.equal(h.store.get().balance, 130);
  h.transport.save = async (value) => { await normalSave(value); throw new TypeError("Failed to fetch"); };
  await assert.rejects(h.store.push());
  h.transport.save = normalSave;
  const reloaded = h.makeStore();
  await reloaded.hydrate();
  assert.equal(reloaded.get().balance, 130);
  assert.equal(reloaded.getStorage().status, "synced");
});

test("pull protects local changes made during the remote read", async () => {
  const h = harness();
  await h.store.hydrate();
  const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
  h.transport.load = () => read.promise;
  const pull = h.store.pull();
  await tick();
  h.store.set(doc(1, "local"));
  read.resolve({ ok: true, envelope: { data: doc(0, "remote"), updatedAt: "remote" } });
  await pull;
  assert.deepEqual(h.store.get(), doc(1, "remote", "local"));
});

test("opt-in sync keeps local notes editable and discards a cloud read after disabling", async () => {
  const h = harness({ config: { cloudSyncOptIn: true, merge: undefined } });
  const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
  const load = mock.method(h.transport, "load", () => read.promise);
  const status = mock.method(h.transport, "status");
  await h.store.hydrate();
  h.store.set(doc(1, "local"));
  mock.timers.tick(500);
  await h.store.refresh();
  assert.equal(status.mock.callCount(), 0);
  assert.equal(load.mock.callCount(), 0);
  assert.deepEqual(h.makeStore().get(), doc(1, "local"));

  const enabling = h.store.setCloudSyncEnabled(true);
  await tick();
  assert.equal(load.mock.callCount(), 1);
  await h.store.setCloudSyncEnabled(false);
  h.store.set(doc(2, "local", "new edit"));
  read.resolve({ ok: true, envelope: { data: doc(1, "remote"), updatedAt: "remote" } });
  await enabling;
  mock.timers.tick(500);
  await h.store.refresh();
  assert.equal(load.mock.callCount(), 1);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.makeStore().get(), doc(2, "local", "new edit"));
  assert.equal(h.store.getStorage().status, "local-only");
});

test("edits debounce into one automatic save of the latest document including deletion", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1, "a"));
  h.store.set(doc(2, "a", "b"));
  h.store.set(doc(3, "b"));
  mock.timers.tick(499);
  await tick();
  assert.deepEqual(h.writes, []);
  assert.equal(h.store.getStorage().status, "local-only");
  mock.timers.tick(1); await tick();
  assert.deepEqual(h.writes, [doc(3, "b")]);
  assert.equal(h.store.getStorage().status, "synced");
  mock.timers.tick(60_000); await tick();
  assert.equal(h.writes.length, 1);
});

test("automatic save follows up an in-flight edit without replaying an acknowledged write", async () => {
  const h = harness(); await h.store.hydrate();
  const response = deferred<void>();
  const save = h.transport.save;
  let calls = 0;
  h.transport.save = async value => { if (++calls === 1) await response.promise; return save(value); };
  h.store.set(doc(1, "first"));
  mock.timers.tick(500); await tick();
  h.store.set(doc(2, "first", "second"));
  response.resolve(); await tick();
  mock.timers.tick(500); await tick();
  assert.deepEqual(h.writes, [doc(1, "first"), doc(2, "first", "second")]);
  mock.timers.tick(60_000); await tick();
  assert.equal(h.writes.length, 2);
});

test("a five-second debounce restarts with each edit and survives background refresh", async () => {
  const h = harness({ config: { saveDebounceMs: 5_000 } });
  await h.store.hydrate();
  h.store.set(doc(1, "first"));
  assert.deepEqual(JSON.parse(disk.get("test")!), doc(1, "first"));
  mock.timers.tick(3_000); await tick();
  assert.deepEqual(h.writes, []);
  h.store.set(doc(2, "latest"));
  await h.store.refresh();
  mock.timers.tick(4_999); await tick();
  assert.deepEqual(h.writes, []);
  assert.equal(h.store.getStorage().status, "local-only");
  mock.timers.tick(1); await tick();
  assert.deepEqual(h.writes, [doc(2, "latest")]);
  mock.timers.tick(60_000); await tick();
  assert.equal(h.writes.length, 1);
});

test("typing during an automatic pre-save read waits for the new idle deadline", async () => {
  const h = harness({ config: { saveDebounceMs: 5_000 } });
  await h.store.hydrate();
  const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
  const load = h.transport.load;
  h.transport.load = () => read.promise;
  h.store.set(doc(1, "first"));
  mock.timers.tick(5_000); await tick();
  h.store.set(doc(2, "latest"));
  read.resolve(await load());
  await tick();
  assert.deepEqual(h.writes, []);
  h.transport.load = load;
  mock.timers.tick(4_999); await tick();
  assert.deepEqual(h.writes, []);
  mock.timers.tick(1); await tick();
  assert.deepEqual(h.writes, [doc(2, "latest")]);
});

test("a queued automatic save cannot bypass a newer edit's idle deadline", async () => {
  const h = harness({ config: { saveDebounceMs: 5_000 } });
  await h.store.hydrate();
  const read = deferred<Awaited<ReturnType<typeof h.transport.load>>>();
  const load = h.transport.load;
  h.transport.load = () => read.promise;
  const refresh = h.store.refresh();
  await tick();
  h.store.set(doc(1, "first"));
  mock.timers.tick(5_000); await tick();
  h.store.set(doc(2, "latest"));
  h.transport.load = load;
  read.resolve(await load());
  await refresh;
  await tick();
  assert.deepEqual(h.writes, []);
  mock.timers.tick(4_999); await tick();
  assert.deepEqual(h.writes, []);
  mock.timers.tick(1); await tick();
  assert.deepEqual(h.writes, [doc(2, "latest")]);
});

test("refresh while typing defers an uncertain operation without reading ahead of its replay", async () => {
  const h = harness({ config: { saveDebounceMs: 5_000 } });
  await h.store.hydrate();
  const context = { operationId: "pending-operation", expected: { generation: "generation", revision: 1 }, updatedAt: "2026-11-12T09:00:00Z" };
  disk.set("test:operation", JSON.stringify({ value: doc(1, "first"), context }));
  disk.set("test:pending", JSON.stringify(doc(1, "first")));
  let reads = 0;
  const load = h.transport.load;
  h.transport.load = () => { reads++; return load(); };
  const save = h.transport.save;
  const contexts: unknown[] = [];
  h.transport.save = (value, operation) => { contexts.push(operation); return save(value, operation); };
  h.store.set(doc(2, "latest"));
  await h.store.refresh();
  assert.equal(reads, 0);
  assert.deepEqual(h.writes, []);
  assert.ok(disk.has("test:operation"));
  mock.timers.tick(5_000); await tick();
  assert.deepEqual(h.writes, [doc(1, "first")]);
  assert.deepEqual(contexts[0], context);
  assert.deepEqual(h.store.get(), doc(2, "latest"));
  mock.timers.tick(5_000); await tick();
  assert.deepEqual(h.writes, [doc(1, "first"), doc(2, "latest")]);
  assert.equal(h.store.getStorage().status, "synced");
});

test("failed automatic saves retain local changes without idle retries", async () => {
  const h = harness(); await h.store.hydrate();
  let attempts = 0;
  h.transport.save = async () => { attempts++; throw new TypeError("Failed to fetch"); };
  h.store.set(doc(1, "offline"));
  mock.timers.tick(500); await tick();
  assert.equal(h.store.getStorage().status, "local-only");
  assert.deepEqual(h.store.get(), doc(1, "offline"));
  mock.timers.tick(60_000); await tick();
  assert.equal(attempts, 1);
});

test("unchanged edits keep a clean status without reads or writes", async () => {
  const h = harness();
  await h.store.hydrate();
  let reads = 0;
  h.transport.load = async () => { reads++; throw new Error("unexpected read"); };
  h.store.set(clone(h.store.get()));
  mock.timers.tick(60_000); await tick();
  assert.equal(reads, 0);
  assert.equal(h.writes.length, 0);
  assert.equal(h.store.getStorage().status, "synced");
});

test("uncertain save followed by another writer asks for reconciliation", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1, "local"));
  h.transport.save = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(h.store.push());
  h.setRemote(doc(2, "other"));
  const reloaded = h.makeStore();
  await reloaded.hydrate();
  assert.equal(reloaded.getStorage().status, "conflict");
  assert.deepEqual(reloaded.get(), doc(1, "local"));
});

test("keep-local conflict resolution acknowledges only its outgoing copy", async () => {
  const h = harness({ config: { merge: undefined } });
  h.store.set(doc(1, "local"));
  await h.store.hydrate();
  assert.equal(h.store.getStorage().status, "conflict");
  const response = deferred<{ ok: true; updatedAt: string }>();
  h.transport.save = () => response.promise;
  const resolving = h.store.resolveConflict("local");
  await tick();
  h.store.set(doc(2, "local", "new"));
  response.resolve({ ok: true, updatedAt: "r1" });
  await resolving;
  assert.deepEqual(JSON.parse(disk.get("test:base")!), doc(1, "local"));
  assert.equal(h.store.getStorage().status, "local-only");
});

test("Savings canonical acknowledgement rebases a later deposit once", async () => {
  const initial = { ...createDefaultSettings(), balance: 100, depositHistory: [] };
  const h = harness<PlannerSettings>({ initial, config: { merge: mergePlannerSettings, normalize: normalizePlannerSettings } });
  await h.store.hydrate();
  h.store.set({ ...initial, balance: 110 });
  const response = deferred<{ ok: true; updatedAt: string; value: PlannerSettings }>();
  h.transport.save = () => response.promise;
  const save = h.store.push();
  await tick();
  h.store.set({ ...initial, balance: 115 });
  response.resolve({ ok: true, updatedAt: "2026-09-26T00:00:00Z", value: { ...initial, balance: 130 } });
  await save;
  assert.equal(h.store.get().balance, 135);
  assert.equal(JSON.parse(disk.get("test:base")!).balance, 130);
});

test("explicit cache-only hydration defers network reads until refresh", async () => {
  const h = harness();
  await h.store.hydrate();
  h.setRemote(doc(2, "remote"));
  let reads = 0;
  let checks = 0;
  const load = h.transport.load;
  h.transport.load = async () => { reads++; return load(); };
  h.transport.status = async () => { checks++; return { configured: true, connected: true }; };
  const reopened = h.makeStore();
  await reopened.hydrate(true);
  assert.deepEqual(reopened.get(), doc(0));
  assert.equal(reads, 0);
  assert.equal(checks, 0);
  assert.equal(h.writes.length, 0);
  await reopened.refresh();
  assert.deepEqual(reopened.get(), doc(2, "remote"));
  assert.equal(reads, 1);
  assert.equal(h.writes.length, 0, "Scheduled refresh must not echo a clean remote change as a save");
});

test("ordinary startup fetches newer cloud data even with an existing cache", async () => {
  const h = harness();
  await h.store.hydrate();
  h.setRemote(doc(2, "remote"));
  const reopened = h.makeStore();
  await reopened.hydrate();
  assert.deepEqual(reopened.get(), doc(2, "remote"));
  assert.equal(reopened.getStorage().status, "synced");
  assert.equal(h.writes.length, 0, "opening a clean cache does not write it back");
});

test("refresh during a pending edit preserves its debounce and then stays idle", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1, "action"));
  await h.store.refresh();
  assert.deepEqual(h.writes, []);
  mock.timers.tick(500); await tick();
  assert.deepEqual(h.writes, [doc(1, "action")]);
  mock.timers.tick(800);
  await tick();
  assert.equal(h.writes.length, 1);
  assert.equal(h.store.getStorage().status, "synced");
});

test("cached startup preserves local edits and reconciles them on the next sync", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1, "local"));
  const reopened = h.makeStore();
  await reopened.hydrate(true);
  assert.equal(h.writes.length, 0);
  await reopened.refresh();
  assert.deepEqual(h.writes, [doc(1, "local")]);
});

test("a cached edit still detects and preserves a concurrent remote edit", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1, "local"));
  h.setRemote(doc(2, "remote"));
  const reopened = h.makeStore();
  await reopened.hydrate(true);
  assert.equal(h.writes.length, 0);
  await reopened.refresh();
  assert.deepEqual(new Set(reopened.get().rows.map(row => row.id)), new Set(["local", "remote"]));
  assert.equal(h.writes.length, 1);
});

// Supabase's jsonb codec changes object key order at every nesting level.
function jsonbOrder<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().reverse().map(key => [key, item[key]]))
      : item));
}

function spendHarness() {
  const initial = createDefaultAppData();
  initial.budget = { dailyLimit: 80000, updatedAt: "2026-10-04T00:00:00Z" };
  initial.revenue.entries = [{ id: "balance", amount: 1000000,
    receivedOn: "2026-10-01", createdAt: "2026-10-01T00:00:00Z" }];
  return harness<AppData>({ initial, config: { normalize: normalizeAppData,
    merge: mergeAppData, getUpdatedAt: data => data.updatedAt } });
}

test("a pending 3600 expense retries against reordered Supabase data without a false conflict", async () => {
  const h = spendHarness();
  await h.store.hydrate();
  const base = clone(h.store.get());
  const next = addExpense(base, { id: "expense-3600", amount: 3600,
    category: "food", note: "", date: "2026-10-04" }).data;
  h.store.set(next);
  const save = h.transport.save;
  h.transport.save = async () => ({ ok: false, error: "Storage unavailable" });
  await assert.rejects(h.store.push());
  h.setRemote(jsonbOrder(base));
  h.transport.save = save;
  const reopened = h.makeStore();
  await reopened.hydrate();
  assert.equal(reopened.getStorage().status, "synced");
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].expenses.filter(row => row.id === "expense-3600").length, 1);
  assert.equal(h.writes[0].selfTax.accrued, next.selfTax.accrued);
});

test("a lost expense acknowledgement is recovered from Supabase without replaying its tax", async () => {
  const h = spendHarness();
  await h.store.hydrate();
  const next = addExpense(h.store.get(), { id: "expense-3600", amount: 3600,
    category: "food", note: "", date: "2026-10-04" }).data;
  h.store.set(next);
  h.transport.save = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(h.store.push());
  h.setRemote(jsonbOrder(next));
  const reopened = h.makeStore();
  await reopened.hydrate();
  assert.equal(reopened.getStorage().status, "synced");
  assert.equal(reopened.get().selfTax.accrued, next.selfTax.accrued);
  assert.equal(reopened.get().expenses.length, 1);
  assert.equal(h.writes.length, 0);
  assert.equal(disk.has("test:pending"), false);
});

test("a clean Spend cache does not write unchanged Supabase data back on refresh", async () => {
  const h = spendHarness();
  await h.store.hydrate();
  h.setRemote(jsonbOrder(h.store.get()));
  await h.store.refresh();
  assert.equal(h.writes.length, 0);
  assert.equal(h.store.getStorage().status, "synced");
});

test("retiring a remote self-tax pot does not echo the normalized document as a write", async () => {
  const h = spendHarness();
  const legacy = clone(h.store.get());
  legacy.selfTax = { accrued: 277996, rate: 15 };
  legacy.revenue.selfTaxDue = 277996;
  h.setRemote(legacy);
  await h.store.hydrate();
  assert.equal(h.store.get().selfTax.accrued, 0);
  assert.equal(h.store.get().revenue.selfTaxDue, undefined);
  await h.store.refresh();
  assert.equal(h.writes.length, 0);
});

test("explicit lifecycle push cancels its text debounce and never rewrites a clean snapshot", async () => {
  const h = harness();
  await h.store.hydrate();
  h.store.set(doc(1,"lifecycle"));
  await h.store.push();
  assert.equal(h.writes.length,1);
  mock.timers.tick(1000);
  await tick();
  assert.equal(h.writes.length,1);
  await h.store.push();
  assert.equal(h.writes.length,1);
});
