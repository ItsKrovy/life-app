import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { addCommander, gamingStore, maxCommander, pauseCommander, removeCommander, setCommanderStartDate, startCommander, switchCommander } from "./store";
import { emptyPlanner, investedDuration, isActiveCommander, isCommanderPaused, normalizePlanner, type Commander } from "./types";

const epoch = Date.parse("2026-11-01T00:00:00Z");
const hour = 3_600_000;
let now = epoch;
const commander = (id: string, fields: Partial<Commander> = {}): Commander => ({
  id, name: id, note: "Keep this note.", startedAt: epoch, maxedAt: null, ...fields,
});
const get = (id: string) => gamingStore.get().commanders.find(value => value.id === id || value.name === id)!;

beforeEach(() => {
  now = epoch;
  mock.method(Date, "now", () => now);
  gamingStore.set(emptyPlanner());
});
afterEach(() => mock.restoreAll());

test("pause freezes invested time and resume retains prior progress without counting the break", () => {
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("Sun Tzu")] });
  now += 2 * hour;
  pauseCommander("Sun Tzu");
  pauseCommander("Sun Tzu");
  assert.equal(isCommanderPaused(get("Sun Tzu")), true);
  assert.equal(isActiveCommander(get("Sun Tzu")), false);
  assert.equal(get("Sun Tzu").pauses?.length, 1);
  assert.equal(investedDuration(get("Sun Tzu"), epoch + 20 * hour), 2 * hour);
  now = epoch + 10 * hour;
  startCommander("Sun Tzu");
  assert.equal(isActiveCommander(get("Sun Tzu")), true);
  assert.equal(get("Sun Tzu").startedAt, epoch);
  assert.equal(get("Sun Tzu").note, "Keep this note.");
  assert.equal(investedDuration(get("Sun Tzu"), epoch + 13 * hour), 5 * hour);
});

test("switch atomically pauses the active commander and starts or resumes the selected commander", () => {
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("Sun Tzu"), commander("Joan", { startedAt: null })] });
  now += 2 * hour;
  let commits = 0;
  const unsubscribe = gamingStore.subscribe(() => { commits++; });
  switchCommander("Joan");
  unsubscribe();
  assert.equal(commits, 1);
  assert.equal(isCommanderPaused(get("Sun Tzu")), true);
  assert.equal(get("Joan").startedAt, now);
  assert.deepEqual(gamingStore.get().commanders.filter(isActiveCommander).map(value => value.id), ["Joan"]);
  now += 3 * hour;
  switchCommander("Sun Tzu");
  assert.equal(isCommanderPaused(get("Joan")), true);
  assert.equal(investedDuration(get("Joan"), epoch + 100 * hour), 3 * hour);
  assert.equal(investedDuration(get("Sun Tzu"), now + hour), 3 * hour);
  assert.deepEqual(gamingStore.get().commanders.filter(isActiveCommander).map(value => value.id), ["Sun Tzu"]);
});

test("invalid switches leave the active investment intact and an ordinary start cannot displace it", () => {
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("active"), commander("queued", { startedAt: null }),
    commander("maxed", { maxedAt: epoch + hour })] });
  const before = gamingStore.get();
  switchCommander("missing");
  switchCommander("maxed");
  switchCommander("active");
  startCommander("queued");
  assert.equal(gamingStore.get(), before);
});

test("paused investments allow a new active commander, stay removable, and cannot be maxed while paused", () => {
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("Sun Tzu")] });
  now += hour;
  pauseCommander("Sun Tzu");
  const before = gamingStore.get();
  maxCommander("Sun Tzu");
  assert.equal(gamingStore.get(), before);
  assert.equal(addCommander("Joan", true), undefined);
  assert.equal(isActiveCommander(get("Joan")), true);
  removeCommander("Sun Tzu");
  assert.deepEqual(gamingStore.get().commanders.map(value => value.name), ["Joan"]);
});

test("completed duration and start-date corrections exclude only overlapping pause periods", () => {
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("Sun Tzu")] });
  now += 2 * hour;
  pauseCommander("Sun Tzu");
  assert.equal(setCommanderStartDate("Sun Tzu", now + 1), "Start date cannot be in the future.");
  now += 5 * hour;
  assert.equal(setCommanderStartDate("Sun Tzu", epoch + 3 * hour), "Start date cannot be after the pause date.");
  startCommander("Sun Tzu");
  now += 3 * hour;
  maxCommander("Sun Tzu");
  assert.equal(investedDuration(get("Sun Tzu"), now + 100 * hour), 5 * hour);
  assert.equal(setCommanderStartDate("Sun Tzu", epoch + 4 * hour), undefined);
  assert.equal(investedDuration(get("Sun Tzu"), now), 3 * hour);
  assert.equal(setCommanderStartDate("Sun Tzu", epoch - hour), undefined);
  assert.equal(investedDuration(get("Sun Tzu"), now), 6 * hour);
  assert.equal(get("Sun Tzu").pauses?.length, 1);
  assert.equal(get("Sun Tzu").maxedAt, now);
});

test("legacy data remains active and malformed or overlapping pauses cannot double subtract time", () => {
  const data = normalizePlanner({ commanders: [commander("legacy"), commander("overlap", { pauses: [
    { pausedAt: epoch + hour, resumedAt: epoch + 4 * hour },
    { pausedAt: epoch + 2 * hour, resumedAt: epoch + 5 * hour },
    { pausedAt: epoch + 9 * hour, resumedAt: epoch + 8 * hour },
    { pausedAt: Number.NaN, resumedAt: null },
  ] }), commander("queued", { startedAt: null, pauses: [{ pausedAt: epoch, resumedAt: null }] })] });
  assert.equal(isActiveCommander(data.commanders[0]), true);
  assert.deepEqual(data.commanders[0].pauses, []);
  assert.deepEqual(data.commanders[1].pauses, [{ pausedAt: epoch + hour, resumedAt: epoch + 5 * hour }]);
  assert.equal(investedDuration(data.commanders[1], epoch + 10 * hour), 6 * hour);
  assert.equal(investedDuration(data.commanders[2], epoch + 10 * hour), 0);
  assert.deepEqual(data.commanders[2].pauses, []);
});

test("normalization preserves completed investments even when a stored pause was never closed", () => {
  const data = normalizePlanner({ commanders: [commander("maxed", { maxedAt: epoch + 10 * hour,
    pauses: [{ pausedAt: epoch + 2 * hour, resumedAt: null }] })] });
  assert.equal(data.commanders[0].maxedAt, epoch + 10 * hour);
  assert.equal(isCommanderPaused(data.commanders[0]), false);
  assert.equal(investedDuration(data.commanders[0], epoch + 100 * hour), 2 * hour);
});
