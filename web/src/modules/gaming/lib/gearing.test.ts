import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { addGear, addGearReminder, removeGear, removeGearReminder, setGearCheckpoint, setGearNote, setGearReminder } from "./gearing-store";
import { gamingStore, setCommanderNote } from "./store";
import { emptyPlanner, isGearComplete, normalizePlanner } from "./types";

const epoch = Date.parse("2026-11-01T00:00:00Z");
let now = epoch;
const item = () => gamingStore.get().gear!.find(item => item.id === "shared")!;

beforeEach(() => {
  now = epoch;
  mock.method(Date, "now", () => now);
  gamingStore.set({ ...emptyPlanner(),
    commanders: [{ id: "shared", name: "Sun Tzu", note: "Commander note", startedAt: epoch, maxedAt: null }],
    queueNotes: [{ id: "shared-note", text: "Commander reminder", beforeCommanderId: "shared", movedAt: epoch }],
    gear: [{ id: "shared", name: "Infantry set", note: "Gear note", blueprintsDone: false, forgedDone: false, completedAt: null }],
  });
});
afterEach(() => mock.restoreAll());

test("both checkpoints are required for history and undoing either restores the gear", () => {
  for (const first of ["blueprintsDone", "forgedDone"] as const) {
    const second = first === "blueprintsDone" ? "forgedDone" : "blueprintsDone";
    setGearCheckpoint("shared", first, true);
    assert.equal(isGearComplete(item()), false);
    assert.equal(item().completedAt, null);
    now += 1_000;
    setGearCheckpoint("shared", second, true);
    assert.equal(isGearComplete(item()), true);
    assert.equal(item().completedAt, now);
    now += 1_000;
    const completed = gamingStore.get();
    setGearCheckpoint("shared", second, true);
    assert.equal(gamingStore.get(), completed);
    setGearCheckpoint("shared", first, false);
    assert.equal(isGearComplete(item()), false);
    assert.equal(item().completedAt, null);
    setGearCheckpoint("shared", second, false);
  }
});

test("gear can progress simultaneously and gear edits preserve all commander data", () => {
  const commanders = gamingStore.get().commanders;
  const commanderNotes = gamingStore.get().queueNotes;
  assert.equal(addGear("Boots"), undefined);
  const boots = gamingStore.get().gear!.find(item => item.name === "Boots")!;
  setGearCheckpoint("shared", "blueprintsDone", true);
  setGearCheckpoint(boots.id, "blueprintsDone", true);
  assert.deepEqual(gamingStore.get().gear!.map(item => item.blueprintsDone), [true, true]);
  setGearNote("shared", "Collect materials next");
  assert.equal(item().note, "Collect materials next");
  assert.equal(gamingStore.get().commanders, commanders);
  assert.equal(gamingStore.get().queueNotes, commanderNotes);
  const gear = gamingStore.get().gear;
  setCommanderNote("shared", "Changed commander note");
  assert.equal(gamingStore.get().gear, gear);
  removeGear(boots.id);
  assert.deepEqual(gamingStore.get().gear!.map(item => item.id), ["shared"]);
});

test("empty names, duplicate gear and stale checkpoint or note edits do not save", () => {
  const before = gamingStore.get();
  assert.equal(addGear(" \n "), "Enter a gear name.");
  assert.equal(addGear("  infantry SET  "), "This gear is already in your list.");
  setGearCheckpoint("missing", "blueprintsDone", true);
  setGearCheckpoint("shared", "blueprintsDone", false);
  setGearNote("shared", "Gear note");
  removeGear("missing");
  assert.equal(gamingStore.get(), before);
});

test("legacy queued, active and completed gear and every reminder migrate without guessing progress", () => {
  const restored = normalizePlanner({ commanders: [], gear: [
    { id: "queued", name: "Helmet", note: "Save blueprints", startedAt: null, maxedAt: null },
    { id: "active", name: "Boots", note: "Save materials", startedAt: epoch, maxedAt: null },
    { id: "done", name: "Weapon", note: "Finished set", startedAt: epoch, maxedAt: epoch + 1_000 },
  ], gearQueueNotes: [
    { id: "before", text: "Pending reminder", beforeGearId: "queued", movedAt: null },
    { id: "after", text: "Saved reminder", beforeGearId: "active", movedAt: epoch, position: "after" },
    { id: "orphan", text: "", beforeGearId: "missing", movedAt: null },
  ] });
  assert.deepEqual(restored.gear!.map(item => [item.blueprintsDone, item.forgedDone, item.completedAt]), [
    [false, false, null], [false, false, null], [true, true, epoch + 1_000],
  ]);
  assert.deepEqual(restored.gear!.map(item => item.note), ["Save blueprints", "Save materials", "Finished set"]);
  assert.deepEqual(restored.gearNotes, [
    { id: "before", text: "Pending reminder", gearId: "queued" },
    { id: "after", text: "Saved reminder", gearId: "active" },
    { id: "orphan", text: "", gearId: "missing" },
  ]);
  assert.deepEqual(normalizePlanner(JSON.parse(JSON.stringify(restored))), restored);
});

test("explicit checkpoints override legacy history and normalization never invents completion dates", () => {
  const data = normalizePlanner({ gear: [
    { id: "corrected", name: "Boots", blueprintsDone: false, forgedDone: true, startedAt: epoch, maxedAt: epoch + 1_000, completedAt: epoch + 1_000 },
    { id: "complete", name: "Helmet", blueprintsDone: true, forgedDone: true, completedAt: -1 },
    { id: "malformed", name: "Weapon", blueprintsDone: "false", forgedDone: 1 },
    { id: "complete", name: "Duplicate" },
  ] });
  assert.equal(isGearComplete(data.gear![0]), false);
  assert.equal(data.gear![0].completedAt, null);
  assert.equal(isGearComplete(data.gear![1]), true);
  assert.equal(data.gear![1].completedAt, 0);
  assert.equal(isGearComplete(data.gear![2]), false);
  assert.equal(data.gear!.length, 3);
  assert.deepEqual(normalizePlanner({ commanders: [] }).gear, []);
  assert.deepEqual(normalizePlanner({ commanders: [] }).gearNotes, []);
});

test("reminders remain editable and removable independently of gear checkpoints", () => {
  const gear = gamingStore.get().gear;
  assert.equal(addGearReminder("  Save materials  "), undefined);
  const reminder = gamingStore.get().gearNotes![0];
  assert.equal(reminder.text, "Save materials");
  setGearReminder(reminder.id, "");
  assert.equal(gamingStore.get().gearNotes![0].text, "");
  assert.equal(gamingStore.get().gear, gear);
  removeGearReminder(reminder.id);
  assert.deepEqual(gamingStore.get().gearNotes, []);
  assert.deepEqual(normalizePlanner({ ...gamingStore.get(), gearQueueNotes: [
    { id: "old", text: "Deleted", beforeGearId: "shared" },
  ] }).gearNotes, []);
});
