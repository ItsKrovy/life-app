import { test } from "node:test";
import assert from "node:assert/strict";
import { editWorkspace } from "./edits";
import type { Rows } from "./store";

const stamp = "2026-01-02T00:00:00.000Z";
test("private edits preserve planner envelopes, foreign slots and unknown fields", () => {
  const path = "state/planner.json";
  const rows: Rows = [
    [path, JSON.stringify({ settings: { name: "A", futureField: 7 }, schema: 2 })],
    ["notes/data.json", '{"value":90071992547409933}'],
  ];
  const changed = editWorkspace(rows, [{ path, before: { name: "A" }, after: { name: "B" } }], stamp);
  assert.deepEqual(JSON.parse(changed[0][1]!), { updatedAt: stamp, settings: { name: "B", futureField: 7 }, schema: 2 });
  assert.deepEqual(rows[1], changed[1]);
  assert.equal(JSON.parse(rows[0][1]!).settings.name, "A");
  const note = { path: rows[1][0], before: {}, after: { title: "new" } };
  assert.throws(() => editWorkspace(rows, [note], stamp));
  assert.throws(() => editWorkspace(rows, [note, note], stamp));
  assert.throws(() => editWorkspace(rows, [{ ...note, path: "unregistered" }], stamp));
  const reserved = "spend/summary.json";
  assert.throws(() => editWorkspace([[reserved, null]], [{ ...note, path: reserved }], stamp));
});

test("private edits cannot change an already received salary or overwrite an unknown schedule field", () => {
  const path = "spend/salary-logs.json";
  const entries = [{ id: "fixture-salary-entry", month: "2026-01", grossUsd: 1, incomeRate: null,
    receipt: { lockedAt: stamp, amountMnt: 10 } }];
  const rows: Rows = [[path, JSON.stringify({ data: { entries } })]];
  assert.throws(() => editWorkspace(rows, [{ path, before: { entries: [] }, after: { entries: [] } }], stamp));
  const heater = "status/data.json";
  const before = { periods: [{ start: "09:00", end: "10:00" }] };
  const edit = { path: heater, before, after: { periods: [] } };
  const next = editWorkspace([[heater, JSON.stringify({ data: before })]], [edit], stamp);
  assert.deepEqual(JSON.parse(next[0][1]!).data.periods, []);
  const extra = { periods: [{ ...before.periods[0], future: true }] };
  assert.throws(() => editWorkspace([[heater, JSON.stringify({ data: extra })]], [edit], stamp));
});
