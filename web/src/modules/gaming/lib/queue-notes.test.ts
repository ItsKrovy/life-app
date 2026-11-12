import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { addQueueNote, gamingStore, maxCommander, moveCommander, pauseCommander, removeCommander, removeQueueNote, setQueueNote, startCommander, switchCommander } from "./store";
import { emptyPlanner, investedDuration, normalizePlanner, type Commander } from "./types";

const epoch = Date.parse("2026-11-01T00:00:00Z");
const hour = 3_600_000;
const commander = (id: string, startedAt: number | null = null): Commander => ({
  id, name: id, note: "Keep commander note.", startedAt, maxedAt: null, pauses: [],
});
const notes = () => gamingStore.get().queueNotes!;
let now = epoch;

beforeEach(() => {
  now = epoch;
  mock.method(Date, "now", () => now);
  gamingStore.set({ ...emptyPlanner(), commanders: [commander("active", epoch), commander("first"), commander("second")] });
});
afterEach(() => mock.restoreAll());

test("adding, editing and deleting reminders preserve every commander and its invested duration", () => {
  const before = gamingStore.get().commanders;
  const duration = investedDuration(before[0], epoch + 4 * hour);
  assert.equal(addQueueNote("second", "  First + second pairing.  "), undefined);
  const id = notes()[0].id;
  assert.deepEqual(notes()[0], { id, text: "First + second pairing.", beforeCommanderId: "second", movedAt: null });
  assert.equal(gamingStore.get().commanders, before);
  setQueueNote(id, "Use a different pair.");
  assert.equal(notes()[0].text, "Use a different pair.");
  setQueueNote(id, "");
  assert.equal(notes()[0].text, "");
  assert.equal(gamingStore.get().commanders, before);
  assert.equal(investedDuration(before[0], epoch + 4 * hour), duration);
  removeQueueNote(id);
  assert.deepEqual(notes(), []);
  assert.equal(gamingStore.get().commanders, before);
});

test("empty reminders, stale targets and unchanged note edits are no-ops", () => {
  const before = gamingStore.get();
  assert.equal(addQueueNote("second", " \n "), "Enter a reminder note.");
  assert.equal(addQueueNote("missing", "A pair"), "This commander is no longer in the queue.");
  assert.equal(addQueueNote("active", "A pair"), "This commander is no longer in the queue.");
  setQueueNote("missing", "A pair");
  removeQueueNote("missing");
  assert.equal(gamingStore.get(), before);
  addQueueNote("second", "A pair");
  const withNote = gamingStore.get();
  setQueueNote(notes()[0].id, "A pair");
  assert.equal(gamingStore.get(), withNote);
});

test("a preserved draft can explicitly save to reminders after its commander starts or is deleted", () => {
  now += hour;
  switchCommander("first");
  removeCommander("second");
  const commanders = gamingStore.get().commanders;
  assert.equal(addQueueNote("first", "Draft for a started commander."), "This commander is no longer in the queue.");
  assert.equal(addQueueNote("second", "Draft for a deleted commander."), "This commander is no longer in the queue.");
  assert.equal(addQueueNote("first", "  Draft for a started commander.  ", true), undefined);
  assert.equal(addQueueNote("second", "Draft for a deleted commander.", true), undefined);
  assert.deepEqual(notes().map(note => [note.beforeCommanderId, note.text, note.movedAt]), [
    ["first", "Draft for a started commander.", now],
    ["second", "Draft for a deleted commander.", now],
  ]);
  assert.equal(gamingStore.get().commanders, commanders);
  const before = gamingStore.get();
  assert.equal(addQueueNote("first", " \n ", true), "Enter a reminder note.");
  assert.equal(addQueueNote("", "A pair", true), "This commander is no longer in the queue.");
  assert.equal(gamingStore.get(), before);
});

test("switching to the commander below a reminder moves only its reminders in the same commit", () => {
  addQueueNote("first", "Active + first.");
  addQueueNote("second", "First + second.");
  addQueueNote("second", "Save these sculptures.");
  now += 2 * hour;
  let commits = 0;
  const unsubscribe = gamingStore.subscribe(() => {
    commits++;
    assert.equal(gamingStore.get().commanders.find(value => value.id === "second")?.startedAt, now);
    assert.deepEqual(notes().map(note => note.movedAt), [null, now, now]);
  });
  switchCommander("second");
  unsubscribe();
  assert.equal(commits, 1);
  assert.equal(investedDuration(gamingStore.get().commanders[0], now + hour), 2 * hour);
  assert.deepEqual(gamingStore.get().commanders.filter(value => value.startedAt === null).map(value => value.id), ["first"]);
  const movedAt = notes()[1].movedAt;
  now += hour;
  pauseCommander("second");
  startCommander("second");
  assert.equal(notes()[1].movedAt, movedAt);
  setQueueNote(notes()[1].id, "Changed after switching.");
  assert.equal(notes()[1].text, "Changed after switching.");
  removeQueueNote(notes()[2].id);
  assert.equal(notes().length, 2);
});

test("failed starts and switches leave notes pending; a successful start moves them", () => {
  addQueueNote("first", "Active + first.");
  const before = gamingStore.get();
  startCommander("first");
  startCommander("missing");
  switchCommander("active");
  switchCommander("missing");
  assert.equal(gamingStore.get(), before);
  now += hour;
  maxCommander("active");
  assert.equal(notes()[0].movedAt, null);
  now += hour;
  startCommander("first");
  assert.equal(notes()[0].movedAt, now);
});

test("reminders follow their commander during reorder and survive removal of that commander", () => {
  addQueueNote("second", "First + second.");
  const note = notes()[0];
  moveCommander("second", -1);
  assert.equal(notes()[0], note);
  assert.deepEqual(gamingStore.get().commanders.map(value => value.id), ["active", "second", "first"]);
  now += hour;
  const remaining = gamingStore.get().commanders.filter(value => value.id !== "second");
  removeCommander("second");
  assert.deepEqual(gamingStore.get().commanders, remaining);
  assert.deepEqual(notes()[0], { ...note, movedAt: now });
});

test("a note under the last queued commander retains its position through reload and moves when that commander starts", () => {
  const commanders = gamingStore.get().commanders;
  assert.equal(addQueueNote("second", "Pair after the last commander.", false, "after"), undefined);
  assert.equal(gamingStore.get().commanders, commanders);
  const note = notes()[0];
  assert.deepEqual(note, { id: note.id, text: "Pair after the last commander.", beforeCommanderId: "second", movedAt: null, position: "after" });
  const restored = normalizePlanner(JSON.parse(JSON.stringify(gamingStore.get())));
  assert.deepEqual(restored.queueNotes, [note]);
  gamingStore.set(restored);
  now += hour;
  switchCommander("second");
  assert.deepEqual(notes(), [{ ...note, movedAt: now }]);
  assert.deepEqual(normalizePlanner(JSON.parse(JSON.stringify(gamingStore.get()))).queueNotes, notes());
});

test("normalization supplies legacy defaults and preserves valid pending, moved and blank reminders", () => {
  assert.deepEqual(normalizePlanner(null).queueNotes, []);
  assert.deepEqual(normalizePlanner({ commanders: [] }).queueNotes, []);
  const data = normalizePlanner({ commanders: [commander("queued"), commander("active", epoch)], queueNotes: [
    { id: "pending", text: "A pair.", beforeCommanderId: "queued", movedAt: null },
    { id: "blank", text: "", beforeCommanderId: "queued", movedAt: null },
    { id: "moved", text: "Already moved.", beforeCommanderId: "active", movedAt: epoch + hour },
    { id: "late", text: "Started on another device.", beforeCommanderId: "active", movedAt: null },
    { id: "orphan", text: "Deleted on another device.", beforeCommanderId: "missing", movedAt: null },
  ] });
  assert.deepEqual(data.queueNotes?.map(note => [note.id, note.movedAt]), [
    ["pending", null], ["blank", null], ["moved", epoch + hour], ["late", epoch], ["orphan", 0],
  ]);
  assert.deepEqual(normalizePlanner(JSON.parse(JSON.stringify(data))), data);
});

test("malformed and duplicate notes cannot break rendering or introduce unstable timestamps", () => {
  const data = normalizePlanner({ commanders: [commander("queued")], queueNotes: [
    null, false, {}, { id: "no-text", beforeCommanderId: "queued", text: 42 },
    { id: "no-target", text: "Pair" }, { id: "", text: "Pair", beforeCommanderId: "queued" },
    { id: "valid", text: "Pair", beforeCommanderId: "queued", movedAt: Number.NaN },
    { id: "valid", text: "Duplicate", beforeCommanderId: "queued", movedAt: epoch },
    { id: "invalid-date", text: "Keep", beforeCommanderId: "missing", movedAt: -1 },
  ] });
  assert.deepEqual(data.queueNotes, [
    { id: "valid", text: "Pair", beforeCommanderId: "queued", movedAt: null },
    { id: "invalid-date", text: "Keep", beforeCommanderId: "missing", movedAt: 0 },
  ]);
});
