import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, type Commit, type Snapshot } from "@/lib/storage-protocol";
import { salaryIncomeRate } from "@/modules/finance/lib/salary-income-rate";
import { salaryLogsSnapshot } from "./salary-log-blob";
import { handleSalaryMobile } from "./salary-mobile.server";
import { SALARY_LOGS_PATH } from "./salary-logs";

test("salary previews, conditional edits, immutable receipts and replay share the Web document", async t => {
  const env = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://fixture.test", COORDINATOR_SECRET: "fixture" };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  let head: Snapshot | null = null;
  const writes: Commit[] = [];
  t.mock.method(globalThis, "fetch", async (target: URL, init: RequestInit) => {
    assert.equal(target.origin, env.COORDINATOR_URL);
    if (target.pathname === "/document") return Response.json({ snapshot: head });
    assert.equal(target.pathname, "/commit");
    const commit = JSON.parse(String(init.body)) as Commit;
    assert.equal(commit.pathname, SALARY_LOGS_PATH);
    assert.ok(matches(head, commit.expected));
    writes.push(commit);
    head = { ...commit, generation: "fixture", revision: writes.length, hash: "fixture", payload: commit.payload as Snapshot["payload"] };
    return Response.json({ snapshot: head });
  });
  const send = (data: object) => handleSalaryMobile(new Request("https://fixture.test/api/kotlin?module=salary-logs",
    { method: "POST", body: JSON.stringify(data) }));
  const exchange = { baseCurrency: "USD", quoteCurrency: "MNT", provider: "tdb", rateDate: "2026-11-15",
    rate: "3500", rateType: "non_cash_buy", fetchedAt: "2026-11-15T00:00:00Z" } as const;
  assert.deepEqual(salaryIncomeRate(exchange), { rate: 3500, date: "2026-11-15" });
  assert.equal(salaryIncomeRate(undefined), null);
  assert.equal(salaryIncomeRate({ ...exchange, rateType: "non_cash_sell" }), null);
  const entry = { id: crypto.randomUUID(), month: "2026-11", grossUsd: 100, incomeRate: salaryIncomeRate(exchange), receipt: null };
  const add = { action: "add", operationId: crypto.randomUUID(), expected: null, entry };
  const preview = await send({ action: "preview", entry });
  assert.equal((await preview.json()).estimate.netMnt, 262500);
  assert.equal((await send({ ...add, entry: { ...entry, grossUsd: 1.111 } })).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await send(add)).status, 200);
  assert.equal((await send(add)).status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].operationId, add.operationId);
  const first = await salaryLogsSnapshot(true);
  assert.equal(first?.canEdit, true);
  assert.deepEqual(first?.entries[0].incomeRate, entry.incomeRate);
  const edit = { action: "edit", operationId: crypto.randomUUID(), expected: first?.version,
    entry: { ...entry, grossUsd: 200, incomeRate: null } };
  assert.equal((await send({ ...edit, expected: null })).status, 409);
  assert.equal((await send(edit)).status, 200);
  const next = await salaryLogsSnapshot(true);
  assert.equal(next?.entries[0].estimatedMnt, null);
  const receive = { action: "receive", operationId: crypto.randomUUID(), expected: next?.version,
    entry: { ...edit.entry, receipt: { amountMnt: 0, lockedAt: "2026-11-16T09:00:00Z" } } };
  assert.equal((await send({ ...receive, entry: { ...receive.entry, grossUsd: 100 } })).status, 409);
  assert.equal((await send(receive)).status, 200);
  assert.equal((await send(receive)).status, 200);
  const locked = await salaryLogsSnapshot(true);
  assert.equal(locked?.totals.months, 1);
  assert.equal(locked?.totals.pending, 0);
  assert.equal((await send({ ...edit, operationId: crypto.randomUUID(), expected: locked?.version })).status, 409);
  assert.equal(writes.length, 3);
});
