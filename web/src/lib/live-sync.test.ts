import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveSync } from "./live-sync";
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("document bursts fetch only affected stores and repeated operations stay idle", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reads: (string[] | undefined)[] = [];
  const live = createLiveSync(async paths => { reads.push(paths ? [...paths] : undefined); });
  const event = { pathname: "spend/data.json", operationId: "expense-1" };
  live.changed(event); live.changed(event);
  live.changed({ pathname: "state/planner.json", operationId: "expense-1" });
  live.changed({ pathname: "notes/data.json", operationId: "note-1" });
  live.changed({ pathname: "notes/data.json", operationId: "note-1" });
  live.changed({ pathname: "fasting/data.json", operationId: "fast-1" });
  live.changed({ pathname: "fasting/data.json", operationId: "fast-1" });
  live.changed({ pathname: "unknown/path", operationId: "invalid" });
  t.mock.timers.tick(300); await tick();
  assert.deepEqual(reads, [["spend/data.json", "state/planner.json", "notes/data.json", "fasting/data.json"]]);
  live.changed(event);
  live.changed({ pathname: "fasting/data.json", operationId: "fast-1" });
  t.mock.timers.tick(3 * 60 * 60_000); await tick();
  assert.equal(reads.length, 1, "there are no periodic refreshes");
  live.stop();
});

test("an event arriving during a read gets one trailing pass; re-subscribe catches missed events", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const reads: (string[] | undefined)[] = [];
  const live = createLiveSync(async paths => {
    reads.push(paths ? [...paths] : undefined);
    if (reads.length === 1) await pending;
  });
  live.changed({ pathname: "status/data.json", operationId: "heater-1" });
  t.mock.timers.tick(300); await tick();
  live.changed({ pathname: "status/data.json", operationId: "heater-2" });
  t.mock.timers.tick(300); await tick();
  assert.equal(reads.length, 1);
  finish(); await tick();
  t.mock.timers.tick(300); await tick();
  assert.deepEqual(reads, [["status/data.json"], ["status/data.json"]]);
  live.reconnect(); live.reconnect();
  t.mock.timers.tick(300); await tick();
  assert.equal(reads.length, 3);
  assert.equal(reads[2], undefined);
  live.reconnect(); live.stop();
  t.mock.timers.tick(300); await tick();
  assert.equal(reads.length, 3);
});

test("pilot invalidations are scoped to their own subscriber and coalesced on reconnect", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0;
  const pilot = createLiveSync(async () => { count++; }, new Set(["vault/shadow.json"]));
  const regular = createLiveSync(async () => assert.fail("shadow reached an ordinary document store"));
  const signal = { pathname: "vault/shadow.json", operationId: "fixture-operation-001" };
  regular.changed(signal);
  pilot.changed({ ...signal, pathname: "spend/data.json" });
  t.mock.timers.tick(300); await tick();
  assert.equal(count, 0);
  pilot.changed(signal); pilot.changed(signal);
  t.mock.timers.tick(300); await tick();
  pilot.changed(signal);
  t.mock.timers.tick(300); await tick();
  assert.equal(count, 1);
  pilot.reconnect(); pilot.reconnect();
  t.mock.timers.tick(300); await tick();
  assert.equal(count, 2);
  pilot.stop(); regular.stop();
});
