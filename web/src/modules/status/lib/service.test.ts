import assert from "node:assert/strict";
import { test } from "node:test";
import { hash, matches, type Commit, type Snapshot } from "@/lib/storage-protocol";
import { handleHeaterMobile } from "./service.server";
import { defaultSchedule } from "./schedule";

test("native heater reads do not commit, and saves recover receipts and reject competing revisions", async (t) => {
  const oldFetch = globalThis.fetch;
  const config = {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test",
    COORDINATOR_SECRET: "fixture",
  };
  const previous = Object.entries(config).map(([key, value]) => {
    const old = process.env[key];
    process.env[key] = value;
    return [key, old] as const;
  });
  t.after(() => {
    globalThis.fetch = oldFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let head: Snapshot | null = null;
  const operations = new Map<string, { request: Commit; snapshot: Snapshot }>();
  let loseAck = true;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    assert.equal(u.origin, config.COORDINATOR_URL);
    if (u.pathname === "/document") {
      assert.equal(u.searchParams.get("pathname"), "status/data.json");
      return Response.json({ snapshot: head });
    }
    assert.equal(u.pathname, "/commit");
    const request: Commit = JSON.parse(init!.body as string);
    assert.equal(request.pathname, "status/data.json");
    const accepted = operations.get(request.operationId);
    if (accepted) {
      assert.deepEqual(request, accepted.request);
      return Response.json({ snapshot: accepted.snapshot });
    }
    if (!matches(head, request.expected))
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    const snapshot: Snapshot = {
      generation: "fixture", revision: (head?.revision ?? 0) + 1, deleted: false,
      payload: request.payload as Snapshot["payload"], pathname: request.pathname, operationId: request.operationId,
      updatedAt: request.updatedAt, hash: await hash(request.payload),
    };
    head = snapshot;
    operations.set(request.operationId, { request, snapshot });
    if (loseAck) {
      loseAck = false;
      throw new TypeError("Response lost after commit");
    }
    return Response.json({ snapshot });
  };

  const url = "https://life.test/api/kotlin?module=status";
  const read = () => handleHeaterMobile(new Request(url));
  const save = (body: object, headers?: HeadersInit) =>
    handleHeaterMobile(new Request(url, { method: "POST", body: JSON.stringify(body), headers }));
  const first = await (await read()).json();
  assert.equal(first.version, null);
  assert.equal(operations.size, 0);

  const input = {
    operationId: crypto.randomUUID(), updatedAt: "2026-11-24T08:00:00.000Z",
    expected: null, schedule: { ...defaultSchedule(), periods: [{ start: "23:30", end: "00:45" }] },
  };
  assert.equal((await save(input, { origin: "https://browser.test" })).status, 401);
  assert.equal((await save({ ...input, schedule: { ...input.schedule, periods: [{ start: "24:00", end: "00:00" }] } })).status, 400);
  assert.equal(operations.size, 0);
  const written = await (await save(input)).json();
  assert.equal(operations.size, 1);
  assert.deepEqual(written.schedule.periods, input.schedule.periods);
  assert.deepEqual(written.version, { generation: "fixture", revision: 1 });

  assert.equal((await save({ ...input, operationId: crypto.randomUUID() })).status, 409);
  const updated = { ...input, expected: written.version, operationId: crypto.randomUUID(), schedule: { ...input.schedule, enabled: false } };
  assert.equal((await save(updated)).status, 200);
  assert.equal((await save(input)).status, 200);
  const latest = await (await read()).json();
  assert.equal(latest.version.revision, 2);
  assert.equal(latest.schedule.enabled, false);
  assert.equal(operations.size, 2);
});
