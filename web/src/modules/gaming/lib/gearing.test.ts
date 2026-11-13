import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { commanderActions, gamingStore, gearingActions } from "./store";
import { emptyPlanner, investedDuration, isActiveCommander, normalizePlanner } from "./types";

const epoch = Date.parse("2026-11-01T00:00:00Z");
const hour = 3_600_000;
let now = epoch;

beforeEach(() => {
  now = epoch;
  mock.method(Date, "now", () => now);
  gamingStore.set({ ...emptyPlanner(),
    commanders: [{ id: "shared", name: "Sun Tzu", note: "Commander note", startedAt: epoch, maxedAt: null }],
    queueNotes: [{ id: "shared-note", text: "Commander reminder", beforeCommanderId: "shared", movedAt: epoch }],
    gear: [{ id: "shared", name: "Infantry set", note: "Gear note", startedAt: null, maxedAt: null }],
  });
});
afterEach(() => mock.restoreAll());

test("gear timing and reminders stay independent of a commander with the same ID", () => {
  const commanders = gamingStore.get().commanders;
  const commanderNotes = gamingStore.get().queueNotes;
  gearingActions.addQueueNote("shared", "Save materials", false, "after");
  gearingActions.start("shared");
  assert.equal(isActiveCommander(gamingStore.get().gear![0]), true);
  assert.equal(isActiveCommander(commanders[0]), true);
  assert.equal(gamingStore.get().gearQueueNotes![0].movedAt, epoch);
  now += 2 * hour;
  gearingActions.pause("shared");
  now += 5 * hour;
  gearingActions.start("shared");
  now += hour;
  gearingActions.max("shared");
  assert.equal(investedDuration(gamingStore.get().gear![0], now), 3 * hour);
  assert.equal(gamingStore.get().commanders, commanders);
  assert.equal(gamingStore.get().queueNotes, commanderNotes);
  const gear = gamingStore.get().gear;
  const gearNotes = gamingStore.get().gearQueueNotes;
  commanderActions.setNote("shared", "Updated commander note");
  assert.equal(gamingStore.get().gear, gear);
  assert.equal(gamingStore.get().gearQueueNotes, gearNotes);
});

test("gear survives a storage round trip with its queue order, notes and target IDs", () => {
  gearingActions.add("Boots", false);
  const boots = gamingStore.get().gear!.find(item => item.name === "Boots")!;
  gearingActions.move(boots.id, -1);
  gearingActions.setNote(boots.id, "Keep blueprints");
  gearingActions.addQueueNote(boots.id, "Refine after crafting");
  const restored = normalizePlanner(JSON.parse(JSON.stringify(gamingStore.get())));
  assert.deepEqual(restored.gear!.map(item => item.name), ["Boots", "Infantry set"]);
  assert.equal(restored.gear![0].note, "Keep blueprints");
  assert.deepEqual(restored.gearQueueNotes, gamingStore.get().gearQueueNotes);
  assert.equal(restored.gearQueueNotes![0].beforeGearId, boots.id);
  assert.deepEqual(normalizePlanner({ commanders: restored.commanders }).gear, []);
  assert.deepEqual(normalizePlanner({ commanders: restored.commanders }).gearQueueNotes, []);
});

test("remote gear starts and deletions recover reminders without moving commander reminders", () => {
  const restored = normalizePlanner({ ...gamingStore.get(),
    gear: [{ id: "shared", name: "Infantry set", startedAt: epoch, maxedAt: null }],
    gearQueueNotes: [
      { id: "pending", text: "Started elsewhere", beforeGearId: "shared", movedAt: null },
      { id: "orphan", text: "Deleted elsewhere", beforeGearId: "missing", movedAt: null },
    ],
  });
  assert.deepEqual(restored.gearQueueNotes!.map(note => note.movedAt), [epoch, 0]);
  assert.deepEqual(restored.queueNotes, gamingStore.get().queueNotes);
});
