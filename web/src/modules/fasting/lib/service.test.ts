import { test } from "node:test";
import assert from "node:assert/strict";
import { changeFasting, handleFastingMobile } from "./service.server";
import {
  hash,
  matches,
  type Commit,
  type Receipt,
  type Snapshot,
} from "@/lib/storage-protocol";
import { emptyFasting, validateFasting } from "./types";
async function verifyNativeCommands(plannedDurationSeconds: number | null) {
  const oldFetch = globalThis.fetch;
  const keys = [
    "DOCUMENT_STORAGE",
    "COORDINATOR_URL",
    "COORDINATOR_SECRET",
  ] as const;
  const old = keys.map((k) => process.env[k]);
  process.env.DOCUMENT_STORAGE = "coordinator";
  process.env.COORDINATOR_URL = "https://coordinator.test";
  process.env.COORDINATOR_SECRET = "fixture";
  const initial = emptyFasting();
  let head: Snapshot = {
    pathname: "fasting/data.json",
    generation: "fixture",
    revision: 1,
    payload: { data: initial },
    updatedAt: initial.updatedAt,
    operationId: "initial-operation",
    deleted: false,
    hash: "fixture",
  };
  const receipts = new Map<string, Receipt>();
  let loseAck = true;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.pathname === "/receipt")
      return Response.json({
        receipt: receipts.get(u.searchParams.get("operationId")!) ?? null,
      });
    if (u.pathname === "/document") return Response.json({ snapshot: head });
    if (u.pathname === "/commit") {
      const c = JSON.parse(init!.body as string) as Commit;
      const requestHash = await hash(c),
        existing = receipts.get(c.operationId);
      if (existing) return Response.json({ snapshot: existing.snapshot });
      if (!matches(head, c.expected))
        return Response.json({ error: "revision_conflict" }, { status: 409 });
      validateFasting((c.payload as { data: unknown }).data);
      head = {
        ...head,
        ...c,
        revision: head.revision + 1,
        payload: c.payload as Snapshot["payload"],
        hash: requestHash,
      };
      receipts.set(c.operationId, {
        requestHash,
        snapshot: structuredClone(head),
      });
      if (loseAck) {
        loseAck = false;
        throw new TypeError("Lost acknowledgement");
      }
      return Response.json({ snapshot: head });
    }
    throw new Error("Unexpected request");
  };
  try {
    const command = {
      action: "start",
      operationId: crypto.randomUUID(),
      at: "2026-10-21T04:00:00Z",
      expected: { generation: "fixture", revision: 1 },
      id: "session-native",
      startedAt: "2026-10-21T00:00:00Z",
      plannedDurationSeconds,
      startTimeZone: "Asia/Ulaanbaatar",
    };
    const first = await changeFasting(command);
    assert.equal(first.data.sessions.length, 1);
    assert.equal(
      first.data.sessions[0].plannedDurationSeconds,
      plannedDurationSeconds,
    );
    assert.equal(head.revision, 2);
    const note = await changeFasting({
      action: "note",
      operationId: crypto.randomUUID(),
      at: "2026-10-21T05:00:00Z",
      expected: first.version,
      id: "session-native",
      note: "A later edit",
    });
    assert.equal(note.data.sessions[0].note, "A later edit");
    const repeated = await changeFasting(command);
    assert.equal(repeated.data.sessions[0].note, "A later edit");
    assert.equal(head.revision, 3);
    await assert.rejects(
      changeFasting({ ...command, id: "other-session" }),
      /дахин ашигласан/,
    );
    await assert.rejects(
      changeFasting({ ...command, operationId: crypto.randomUUID() }),
      /Another device/,
    );
    const end = await changeFasting({
      action: "end",
      id: "session-native",
      operationId: crypto.randomUUID(),
      at: "2026-10-21T22:00:00Z",
      endedAt: "2026-10-21T12:00:00Z",
      expected: note.version,
    });
    assert.equal(end.data.sessions[0].endedAt, "2026-10-21T12:00:00Z");
    const blocked = await handleFastingMobile(
      new Request("https://life.test/api/kotlin?module=fasting", {
        method: "POST",
        headers: { origin: "https://other.test" },
        body: '{"action":"read"}',
      }),
    );
    assert.equal(blocked.status, 401);
  } finally {
    globalThis.fetch = oldFetch;
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
}

for (const plannedDurationSeconds of [57600, null])
  test(`native commands preserve ${plannedDurationSeconds === null ? "Marathon" : "timed"} sessions across lost acknowledgements and later edits`, () =>
    verifyNativeCommands(plannedDurationSeconds));
