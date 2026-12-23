import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { billEditing, handleBillsMobile } from "./mobile.server";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type SubscriptionsData } from "./types";

function billFixture(t: TestContext, initial = createDefaultSubscriptionsData()) {
  const environment = {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test", COORDINATOR_SECRET: "fixture",
  };
  for (const [key, value] of Object.entries(environment)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const pathname = "subscriptions/data.json";
  const getData = () => (snapshot.payload as { data: SubscriptionsData }).data;
  let snapshot: Snapshot = {
    pathname, generation: "test", revision: 1, operationId: "initial", hash: "test",
    deleted: false, updatedAt: "2026-11-25T00:00:00.000Z",
    payload: { data: initial, extra: "preserve envelope" },
  };
  const receipts = new Map<string, Receipt>();
  t.mock.method(globalThis, "fetch", async (target: URL, init?: RequestInit) => {
    assert.equal(target.origin, environment.COORDINATOR_URL);
    if (target.pathname === "/receipt") return Response.json({
      receipt: receipts.get(target.searchParams.get("operationId")!) ?? null,
    });
    if (target.pathname === "/document") return Response.json({ snapshot });
    assert.equal(target.pathname, "/commit");
    const commit = JSON.parse(init!.body as string) as Commit;
    assert.equal(commit.pathname, pathname);
    assert.equal(commit.source, "ui");
    assert.ok(matches(snapshot, commit.expected));
    snapshot = { ...snapshot, revision: snapshot.revision + 1,
      operationId: commit.operationId, updatedAt: commit.updatedAt, payload: commit.payload as Snapshot["payload"] };
    receipts.set(commit.operationId, { requestHash: "test", snapshot });
    return Response.json({ snapshot });
  });

  const send = (body: object, headers?: HeadersInit) => handleBillsMobile(new Request(
    "https://life.test/api/kotlin?module=bills", { method: "POST", headers, body: JSON.stringify(body) },
  ));
  return { send, getData, receipts, get snapshot() { return snapshot; }, set snapshot(value: Snapshot) { snapshot = value; } };
}

test("desktop bill edits preserve a concurrent payment and retry the same accepted save", async (t) => {
  const fixture = billFixture(t);
  const { send, getData, receipts } = fixture;
  const bill = { name: "Electricity", currency: "MNT", category: "Utilities", amount: 1234.56,
    frequency: "monthly", nextDue: "2026-11-30", autopay: false, essential: true, notes: "", remarks: "" };
  const add = { id: null, expected: null, operationId: crypto.randomUUID(), bill };
  assert.equal((await send(add, { origin: "https://browser.test" })).status, 401);
  assert.equal((await send({ ...add, bill: { ...bill, nextDue: "2026-11-31" } })).status, 400);
  assert.deepEqual(await (await send(add)).json(), { ok: true, id: add.operationId });
  assert.equal((await send(add)).status, 200);
  assert.equal(receipts.size, 1);
  assert.equal(getData().bills[0].anchorDay, 30);
  const opened = billEditing(getData()).items[0];

  const data = getData();
  const pay = { id: "payment", billId: opened.id, name: bill.name, amount: bill.amount,
    dueDate: bill.nextDue, paidOn: "2026-11-25", nextDue: "2026-12-30" };
  const link = { electricityAccountCode: "555", discount: { percent: 10,
    startsOn: "2026-11-30", endsOn: "2027-01-01" }, serviceWindow: { kind: "calendar" as const } };
  const snapshot = fixture.snapshot;
  fixture.snapshot = { ...snapshot, revision: snapshot.revision + 1,
    payload: { ...(snapshot.payload as object), data: {
      ...data, payments: [pay], bills: data.bills.map(item => ({ ...item, ...link, nextDue: pay.nextDue })),
    } } };
  const rename = { id: opened.id, expected: opened.fields, operationId: crypto.randomUUID(),
    bill: { ...opened.fields, name: "Home electricity" } };
  assert.equal((await send(rename)).status, 200);
  assert.equal(getData().bills[0].nextDue, pay.nextDue);
  assert.equal(getData().bills[0].name, "Home electricity");
  for (const [key, value] of Object.entries(link)) assert.deepEqual(getData().bills[0][key as keyof typeof link], value);
  assert.deepEqual(getData().payments, [pay]);
  assert.equal((fixture.snapshot.payload as { extra: string }).extra, "preserve envelope");
  assert.equal((await send({ ...rename, operationId: crypto.randomUUID(), bill: { ...bill, name: "Conflicting rename" } })).status, 409);
  assert.equal((await send({ ...rename, bill: { ...bill, name: "Different request with same ID" } })).status, 409);
  assert.equal((await send(rename)).status, 200);
  assert.equal(receipts.size, 2);
});

test("workspace hourly edits recompute the refill and protect concurrent balance updates", async (t) => {
  const credit = { rate: "0.5", balance: "2.45", threshold: "1", observedAt: "2027-01-04T14:30:00.000Z" };
  const data = normalizeSubscriptionsData({ bills: [{ id: "compute", name: "Compute", amount: 12.5,
    currency: "USD", frequency: "hourly", hourlyCredit: credit }] });
  const { send, getData, receipts } = billFixture(t, data);
  assert.equal(JSON.stringify(billEditing(data, true)).includes("hourlyCredit"), false);
  const editing = billEditing(data, true, true);
  assert.deepEqual(editing.items, []);
  const [{ id, fields: expected }] = editing.hourlyItems!;
  assert.equal(expected.nextDue, "2027-01-05");
  assert.deepEqual(expected.hourlyCredit, credit);
  const updated = { ...credit, balance: "-0.2", rate: "0.123456789012", observedAt: "2027-01-04T15:00:00.123Z" };
  const change = { id, expected, operationId: crypto.randomUUID(), bill: { ...expected, hourlyCredit: updated } };
  for (const invalid of [{ rate: "0" }, { threshold: "-1" }, { observedAt: "invalid" }, { balance: 1 }])
    assert.equal((await send({ ...change, bill: { ...expected, hourlyCredit: { ...credit, ...invalid } } })).status, 400);
  for (const invalid of [{ frequency: "monthly" }, { amount: 0 }, { hourlyCredit: null }, { remarks: "SMS" }])
    assert.equal((await send({ ...change, bill: { ...expected, ...invalid } })).status, 400);
  assert.equal((await send({ ...change, id: null, expected: null })).status, 400);
  assert.equal(receipts.size, 0);
  assert.equal((await send(change)).status, 200);
  assert.equal((await send(change)).status, 200);
  assert.equal(receipts.size, 1);
  assert.equal(getData().bills[0].nextDue, "2027-01-04");
  assert.equal(getData().bills[0].anchorDay, 4);
  const essential = { id, expected, operationId: crypto.randomUUID(), bill: { ...expected, essential: true } };
  assert.equal((await send(essential)).status, 200);
  assert.equal(getData().bills[0].essential, true);
  assert.equal(getData().bills[0].nextDue, "2027-01-04");
  assert.deepEqual(getData().bills[0].hourlyCredit, updated);
  assert.equal((await send({ ...change, operationId: crypto.randomUUID(),
    bill: { ...expected, hourlyCredit: { ...credit, balance: "3" } } })).status, 409);
  assert.equal(receipts.size, 2);
});
