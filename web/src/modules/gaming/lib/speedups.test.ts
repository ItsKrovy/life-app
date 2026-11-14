import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { gamingStore, setCommanderNote } from "./store";
import { emptyPlanner, normalizePlanner } from "./types";
import { removeSpeedupSnapshot, saveSpeedupSnapshot, setSpeedupSnapshotSpending } from "./speedup-store";
import { normalizeSpeedupSnapshots, parseSpeedupMinutes, parseSpeedupText, speedupDailyStats, type SpeedupAmounts, type SpeedupSnapshot } from "./speedups";

const sample: SpeedupAmounts = { building: 33107, research: 40815, training: 623188, healing: 55900, universal: 560173 };
beforeEach(() => gamingStore.set(emptyPlanner()));
afterEach(() => gamingStore.set(emptyPlanner()));

test("reads the RoK totals screen by category, including bare universal Speedup", () => {
  assert.deepEqual(parseSpeedupText("Speedup Type    Total Duration\nBuilding Speedup 33,107m\nResearch Speedup 40,815m\nTraining Speedup 623,188m\nHealing Speedup 55,900m\nSpeedup 560,173m"), sample);
  assert.deepEqual(parseSpeedupText("Training Speedup\n623,188m\nBuilding Speed Up 33 107m\nGeneral Speedup 560.173m"), {
    building: 33107, training: 623188, universal: 560173,
  });
});

test("missing, ambiguous and malformed rows cannot shift totals or silently turn into zero", () => {
  assert.deepEqual(parseSpeedupText("Building Speedup unreadable\nTraining Speedup 623,188m\nHealing Speedup\n55,900m\nSpeedup 0m"), { training: 623188, healing: 55900, universal: 0 });
  assert.deepEqual(parseSpeedupText("Building Speedup 30m\nBuilding Speedup 40m\nForging Speedup 90m\nTraining Speedup 3.5m\nHealing Speedup 90h"), {});
  for (const input of ["", "-1", "3.5", "1e3", "33,10", "NaN", "9007199254740992"]) assert.equal(parseSpeedupMinutes(input), null, input);
  assert.equal(parseSpeedupMinutes("0"), 0);
  assert.equal(parseSpeedupMinutes(" 33,107 "), 33107);
});

test("snapshots replace current stock rather than adding to it, preserving commander and gear data", () => {
  const initial = { ...emptyPlanner(), commanders: [{ id: "sun", name: "Sun Tzu", note: "Keep", startedAt: null, maxedAt: null }],
    gear: [{ id: "boots", name: "Boots", note: "Keep", blueprintsDone: true, forgedDone: false, completedAt: null }] };
  gamingStore.set(initial);
  assert.equal(saveSpeedupSnapshot(sample, 1_000), undefined);
  assert.equal(saveSpeedupSnapshot({ ...sample, training: 10 }, 2_000), undefined);
  assert.equal(gamingStore.get().speedups![0].minutes.training, 10);
  assert.equal(gamingStore.get().speedups![1].minutes.training, 623188);
  assert.equal(gamingStore.get().commanders, initial.commanders);
  assert.equal(gamingStore.get().gear, initial.gear);
  const snapshots = gamingStore.get().speedups;
  setCommanderNote("sun", "Changed");
  assert.equal(gamingStore.get().speedups, snapshots);
  assert.deepEqual(normalizePlanner(JSON.parse(JSON.stringify(gamingStore.get()))).speedups, snapshots);
  removeSpeedupSnapshot(snapshots![0].id);
  assert.deepEqual(gamingStore.get().speedups![0].minutes, sample);
});

test("invalid snapshots cannot save and old documents normalize without inventing inventory", () => {
  const before = gamingStore.get();
  assert.ok(saveSpeedupSnapshot({ ...sample, healing: -1 }));
  assert.ok(saveSpeedupSnapshot({ ...sample, healing: NaN }));
  assert.ok(saveSpeedupSnapshot(sample, Date.now() + 60_000));
  assert.ok(saveSpeedupSnapshot({ building: 3 } as SpeedupAmounts));
  removeSpeedupSnapshot("missing");
  assert.equal(gamingStore.get(), before);
  assert.deepEqual(normalizePlanner({ commanders: [] }).speedups, []);
  assert.deepEqual(normalizeSpeedupSnapshots([
    { id: "valid", capturedAt: 0, minutes: sample }, { id: "valid", capturedAt: 10, minutes: sample },
    { id: "partial", capturedAt: 0, minutes: { training: 1 } }, { id: "bad-time", capturedAt: "2026-11-13", minutes: sample },
  ]), [{ id: "valid", capturedAt: 0, minutes: sample }]);
});

function snapshot(id: string, date: string, days: number, building = 0): SpeedupSnapshot {
  return { id, capturedAt: Date.parse(date), minutes: { building, research: 0, training: 0, healing: 0, universal: days * 1440 } };
}

test("400 days starting stock then 410 the next day means 10 gained and 10 days per day", () => {
  const rows = speedupDailyStats([snapshot("next", "2026-11-11T09:00:00Z", 410), snapshot("start", "2026-11-10T09:00:00Z", 400)], "universal");
  assert.equal(rows[0].gained, 10 * 1440);
  assert.equal(rows[0].change, 10 * 1440);
  assert.equal(rows[0].average, 10 * 1440);
  assert.equal(rows[1].gained, 0);
  assert.equal(rows[1].average, null);
});

test("daily stats use the first-ever baseline, last daily observation, gaps, negative changes and category filters", () => {
  const history = [snapshot("fourth", "2026-11-13T09:00:00Z", 415, 1440), snapshot("third", "2026-11-11T12:00:00Z", 420, 1440),
    snapshot("second", "2026-11-10T12:00:00Z", 405), snapshot("first", "2026-11-10T09:00:00Z", 400)];
  const rows = speedupDailyStats(history, "universal");
  assert.deepEqual(rows.map(row => row.date), ["2026-11-13", "2026-11-11", "2026-11-10"]);
  assert.equal(rows[2].stock, 405 * 1440);
  assert.equal(rows[2].gained, 5 * 1440);
  assert.equal(rows[2].average, null);
  assert.equal(rows[0].gained, 15 * 1440);
  assert.equal(rows[0].average, 5 * 1440);
  assert.equal(rows[0].change, -5 * 1440);
  assert.equal(rows[0].daysSincePrevious, 2);
  assert.equal(speedupDailyStats(history, "building")[0].average, 1440 / 3);
  assert.equal(speedupDailyStats(history, "universal")[0].gained, 15 * 1440);
});

test("local midnight and year boundaries use calendar days in Ulaanbaatar", () => {
  const rows = speedupDailyStats([snapshot("next", "2027-01-01T16:01:00Z", 410), snapshot("first", "2026-12-31T15:59:00Z", 400)], "universal");
  assert.equal(rows[1].date, "2026-12-31");
  assert.equal(rows[0].date, "2027-01-02");
  assert.equal(rows[0].average, 5 * 1440);
});

test("each speedup type keeps its own stock, gain and daily average", () => {
  const history: SpeedupSnapshot[] = [
    { id: "next", capturedAt: Date.parse("2026-11-11T09:00:00Z"), minutes: { building: 2880, research: 4320, training: 15840, healing: 5760, universal: 33120 } },
    { id: "start", capturedAt: Date.parse("2026-11-10T09:00:00Z"), minutes: { building: 1440, research: 1440, training: 14400, healing: 7200, universal: 28800 } },
  ];
  for (const [category, stock, gain] of [["training", 15840, 1440], ["healing", 5760, -1440], ["universal", 33120, 4320], ["building", 2880, 1440], ["research", 4320, 2880]] as const) {
    const latest = speedupDailyStats(history, category)[0];
    assert.equal(latest.stock, stock, category);
    assert.equal(latest.gained, gain, category);
    assert.equal(latest.change, gain, category);
    assert.equal(latest.average, gain, category);
  }
});

test("spending flags save and round-trip without changing stock or other planner data", () => {
  const initial = { ...emptyPlanner(), commanders: [{ id: "sun", name: "Sun Tzu", note: "Keep", startedAt: null, maxedAt: null }] };
  gamingStore.set(initial);
  saveSpeedupSnapshot(sample, 1_000, true);
  const saved = gamingStore.get();
  const checkpoint = saved.speedups![0];
  assert.equal(checkpoint.spending, true);
  assert.deepEqual(normalizePlanner(JSON.parse(JSON.stringify(saved))).speedups, saved.speedups);
  setSpeedupSnapshotSpending(checkpoint.id, true);
  setSpeedupSnapshotSpending("missing", true);
  assert.equal(gamingStore.get(), saved);
  setSpeedupSnapshotSpending(checkpoint.id, false);
  assert.equal(gamingStore.get().speedups![0].spending, undefined);
  assert.equal(gamingStore.get().speedups![0].minutes, checkpoint.minutes);
  assert.equal(gamingStore.get().commanders, initial.commanders);
  assert.equal(gamingStore.get().speedups![0].capturedAt, 1_000);
  assert.deepEqual(normalizeSpeedupSnapshots([{ ...checkpoint, spending: "true" }]), [{ id: checkpoint.id, capturedAt: 1_000, minutes: sample }]);
});

test("spending checkpoints preserve prior gains and start future gains from the lower stock", () => {
  const history = [snapshot("start", "2026-11-10T09:00:00Z", 400), snapshot("earned", "2026-11-11T09:00:00Z", 410),
    { ...snapshot("spent", "2026-11-12T09:00:00Z", 200), spending: true }, snapshot("next", "2026-11-13T09:00:00Z", 210)];
  const rows = speedupDailyStats(history, "universal");
  assert.deepEqual(rows.map(row => [row.stock / 1440, row.change / 1440, row.gained / 1440]), [
    [210, 10, 20], [200, 0, 10], [410, 10, 10], [400, 0, 0],
  ]);
  assert.equal(rows[0].average, 20 * 1440 / 3);
  gamingStore.set({ ...emptyPlanner(), speedups: history });
  setSpeedupSnapshotSpending("spent", false);
  assert.equal(speedupDailyStats(gamingStore.get().speedups!, "universal")[0].gained, -190 * 1440);
  setSpeedupSnapshotSpending("spent", true);
  assert.equal(speedupDailyStats(gamingStore.get().speedups!, "universal")[0].gained, 20 * 1440);
  removeSpeedupSnapshot("spent");
  assert.equal(speedupDailyStats(gamingStore.get().speedups!, "universal")[0].gained, -190 * 1440);
});

test("same-day earnings survive consecutive spending checkpoints before daily grouping", () => {
  const history = [snapshot("start", "2026-11-10T08:00:00Z", 400), snapshot("earned", "2026-11-10T09:00:00Z", 410),
    { ...snapshot("spent", "2026-11-10T10:00:00Z", 200), spending: true },
    { ...snapshot("spent-again", "2026-11-10T11:00:00Z", 150), spending: true },
    snapshot("later", "2026-11-10T12:00:00Z", 155), { ...snapshot("last", "2026-11-10T13:00:00Z", 100), spending: true },
    snapshot("next", "2026-11-13T09:00:00Z", 110)];
  const rows = speedupDailyStats(history.reverse(), "universal");
  assert.equal(rows[1].stock, 100 * 1440);
  assert.equal(rows[1].change, 15 * 1440);
  assert.equal(rows[1].average, null);
  assert.equal(rows[0].change, 10 * 1440);
  assert.equal(rows[0].gained, 25 * 1440);
  assert.equal(rows[0].average, 25 * 1440 / 3);
  assert.equal(rows[0].daysSincePrevious, 3);
});

test("spending excludes the checkpoint change for every category across local midnight", () => {
  const history: SpeedupSnapshot[] = [
    { id: "start", capturedAt: Date.parse("2026-11-10T15:57:00Z"), minutes: sample, spending: true },
    { id: "spent", capturedAt: Date.parse("2026-11-10T15:59:00Z"), minutes: { building: 0, research: 0, training: 0, healing: 0, universal: 0 }, spending: true },
    { id: "next", capturedAt: Date.parse("2026-11-10T16:01:00Z"), minutes: { building: 60, research: 120, training: 180, healing: 240, universal: 300 } },
  ];
  for (const category of ["building", "research", "training", "healing", "universal"] as const) {
    const rows = speedupDailyStats(history, category);
    assert.equal(rows[0].date, "2026-11-11");
    assert.equal(rows[0].gained, history[2].minutes[category]);
    assert.equal(rows[0].change, history[2].minutes[category]);
    assert.equal(rows[0].average, history[2].minutes[category]);
    assert.equal(rows[1].gained, 0);
  }
});
