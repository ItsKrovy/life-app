import assert from "node:assert/strict";
import { test } from "node:test";
import { goldHeadReport, normalizeGoldHeads, parseTotal } from "./gold-heads";
import { updateGoldHeads } from "./gold-heads.server";
import { gamingStore, recordGoldHeads, undoGoldHeads } from "./store";
import { emptyPlanner, normalizePlanner } from "./types";

const commander = { id: "c", name: "Paused", note: "Save", startedAt: 1, maxedAt: null,
  skillLevels: [5, 5, 1, 0] as const, pauses: [{ pausedAt: 2, resumedAt: null }] };
const epoch = Date.parse("2026-12-01T15:59:00Z");
const entry = (total: number, recordedAt = epoch) => ({ id: String(recordedAt), total, recordedAt });
const report = (total: number) => goldHeadReport({ ...emptyPlanner(), goldHeads: [entry(total)] });

test("legacy data, malformed snapshots and absolute count validation", () => {
  assert.deepEqual(normalizePlanner({ commanders: [] }).goldHeads, []);
  assert.deepEqual(normalizeGoldHeads([entry(1), entry(3), entry(-1, 2), entry(2, epoch + 1), null, entry(2, NaN)]),
    [entry(2, epoch + 1), entry(1)]);
  assert.equal(parseTotal(" 1,000 "), 1000);
  assert.equal(parseTotal("0"), 0);
  for (const value of ["", "-1", "3.5", "1e5", "3,45", "12 35", "1k", "2147483648"]) assert.equal(parseTotal(value), null);
});

test("fresh expertise and milestone cutoffs use the same cumulative upgrade costs", () => {
  assert.deepEqual(report(0).milestones.map(row => row.cost), [50, 190, 380, 690]);
  for (const [amount, affordable, next] of [[0, 0, 10], [49, 3, 1], [50, 4, 30], [190, 8, 45],
    [380, 12, 75], [689, 15, 1], [690, 16, null], [720, 16, null]] as const) {
    const result = report(amount).fresh;
    assert.equal(result.affordable, affordable);
    assert.equal(result.next, next);
    assert.equal(result.missing, Math.max(0, 690 - amount));
    assert.equal(result.surplus, Math.max(0, amount - 690));
    assert.equal(result.percent === 100, amount >= 690);
  }
  assert.equal(report(345).fresh.percent, 50);
});

test("inventory comparisons never start, resume or spend on a commander, and undo targets only the latest ID", () => {
  const original = normalizePlanner({ commanders: [commander, { ...commander, id: "queued", startedAt: null },
    { ...commander, id: "other", usesGoldHeads: false }, { ...commander, id: "done", maxedAt: 4 }] });
  gamingStore.set(original);
  recordGoldHeads("345");
  const first = gamingStore.get().goldHeads![0];
  const result = goldHeadReport(gamingStore.get());
  assert.deepEqual(result.commanders.map(c => [c.id, c.invested, c.missing, c.percent]),
    [["c", 190, 155, 69], ["queued", 190, 155, 69]]);
  recordGoldHeads("0");
  undoGoldHeads(first.id);
  assert.equal(goldHeadReport(gamingStore.get()).total, 0);
  undoGoldHeads(gamingStore.get().goldHeads![0].id);
  assert.deepEqual(gamingStore.get().goldHeads, [first]);
  assert.equal(gamingStore.get().commanders, original.commanders);
});

test("calendar pace uses net gains including drops, and only projects positive multi-day growth", () => {
  function stats(total: number, minutes: number) {
    return goldHeadReport({ ...emptyPlanner(), goldHeads: [entry(total, epoch + minutes * 60000), entry(180)] });
  }
  assert.equal(stats(190, 0).daily, null);
  assert.equal(stats(190, 0).fresh.eta, null);
  assert.equal(stats(190, 1).days, 1);
  assert.equal(stats(190, 1).daily, 10);
  assert.equal(stats(190, 1).fresh.etaDays, 50);
  assert.equal(stats(190, 1).fresh.eta, "2027-01-21");
  assert.equal(stats(190, 1441).daily, 5);
  assert.equal(stats(150, 1).history[0].change, -30);
  assert.equal(stats(150, 1).fresh.eta, null);
  assert.equal(stats(180, 1).fresh.eta, null);
  assert.equal(stats(690, 1).fresh.eta, null);
});

test("native saves patch only the inventory, retry safely, and refuse stale writes and undo", () => {
  const data = { ...emptyPlanner(), commanders: [commander], futureField: "keep" };
  const initial = { payload: { data }, updatedAt: new Date(epoch) };
  const change = { operationId: "operation-gold-123", expectedId: null, total: 321 };
  const saved = updateGoldHeads(initial, change, epoch).save!;
  assert.deepEqual(saved.payload.data, { ...data, updatedAt: new Date(epoch + 1).toISOString(),
    goldHeads: [{ id: change.operationId, total: 321, recordedAt: epoch + 1 }] });
  assert.equal(updateGoldHeads(saved, change).save, null);
  assert.throws(() => updateGoldHeads(saved, { ...change, operationId: "stale" }), { status: 409 });
  assert.throws(() => updateGoldHeads(saved, { ...change, total: null, expectedId: "older" }), { status: 409 });
  assert.deepEqual(updateGoldHeads(saved, { operationId: "undo", total: null, expectedId: change.operationId }).save!.payload.data.goldHeads, []);
});

test("native endpoint uses coordinator revisions and a stable operation without exposing planner notes", async t => {
  const { loadGoldHeads, handleGoldHeads } = await import("./gold-heads.server");
  const env = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.invalid", COORDINATOR_SECRET: "fixture" };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  const change = { operationId: "fixture-inventory-001", total: 345, expectedId: null };
  const snapshot = { generation: "fixture", revision: 2, deleted: false, updatedAt: new Date(epoch).toISOString(),
    payload: { data: { ...emptyPlanner(), commanders: [commander] } } };
  let commits = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.hostname, "coordinator.invalid");
    if (url.pathname === "/commit") {
      const commit = JSON.parse(String(init.body));
      assert.deepEqual(commit.expected, { generation: "fixture", revision: 2 });
      assert.equal(commit.pathname, "gaming/data.json");
      assert.equal(commit.operationId, change.operationId);
      snapshot.payload = commit.payload;
      snapshot.revision++;
      commits++;
    } else assert.equal(url.searchParams.get("pathname"), "gaming/data.json");
    return Response.json({ snapshot });
  });
  const post = (body: unknown) => handleGoldHeads(new Request("https://hub.invalid/api/kotlin?module=gold-heads",
    { method: "POST", body: JSON.stringify(body) }));
  assert.equal((await post({ ...change, total: -1 })).status, 400);
  assert.equal((await post({ ...change, total: null })).status, 400);
  assert.equal((await post(change)).status, 200);
  assert.equal((await post(change)).status, 200);
  assert.equal((await post({ ...change, operationId: "fixture-inventory-002" })).status, 409);
  const report = await loadGoldHeads();
  assert.equal(report.fresh.percent, 50);
  assert.equal(report.commanders[0].missing, 155);
  assert.ok(!("note" in report.commanders[0]));
  assert.equal(commits, 1);
});
