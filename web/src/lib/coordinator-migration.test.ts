import { test } from "node:test";
import assert from "node:assert/strict";
import { planBootstrap, verifyBaseline } from "./coordinator-migration";
import { hash, type Snapshot } from "./storage-protocol";
const row = { pathname: "state/planner.json", payload: { balance: 5 }, updatedAt: "2026-09-26T00:00:00.000Z" };
async function seeded(): Promise<Snapshot> {
  const c = (await planBootstrap(row.pathname, row, null))!;
  return { ...c, payload: { balance: 5 }, generation: "generation-12345678", revision: 1,
    hash: await hash({ payload: c.payload, deleted: false }) };
}
test("bootstrap retries use the same operation and a partial run resumes without extra commits", async () => {
  assert.deepEqual(await planBootstrap(row.pathname, row, null), await planBootstrap(row.pathname, row, null));
  const current = await seeded();
  assert.equal(await planBootstrap(row.pathname, row, current), null);
  assert.equal(await verifyBaseline(row.pathname, row, current), current);
});
test("a changed baseline advances a bootstrap conditionally, never a live head", async () => {
  const current = await seeded();
  const changed = { ...row, payload: { balance: 8 } };
  const plan = (await planBootstrap(row.pathname, changed, current))!;
  assert.deepEqual(plan.expected, { generation: current.generation, revision: 1 });
  assert.notEqual(plan.operationId, current.operationId);
  await assert.rejects(planBootstrap(row.pathname, changed, { ...current, operationId: "live-operation-1234567" }), /live data/);
  await assert.rejects(verifyBaseline(row.pathname, changed, current), /differs/);
});
test("missing rows become tombstones and corrupt snapshots never pass verification", async () => {
  assert.equal((await planBootstrap(row.pathname, undefined, null))?.deleted, true);
  const current = await seeded();
  await assert.rejects(verifyBaseline(row.pathname, row, { ...current, payload: { balance: 999 } }), /differs/);
  await assert.rejects(planBootstrap(row.pathname, row, { ...current, payload: { balance: 999 } }), /valid bootstrap/);
});
