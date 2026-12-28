import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { handleReplicaRequest } from "./storage-replica";
import { hash, replicaKey, type Snapshot } from "./storage-protocol";

test("Supabase replica requests round-trip through real Postgres JSONB", async t => {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const directory = await mkdtemp(join(tmpdir(), "life-replica-test-"));
  const pg = new EmbeddedPostgres({ databaseDir: join(directory, "db"), port,
    persistent: false, onLog: () => {}, onError: () => {} });
  const previousSecret = process.env.REPLICA_SECRET;
  const previousNamespace = process.env.REPLICA_NAMESPACE;
  const secret = "replica-test-secret-at-least-32-characters";
  const namespace = "replica-test";
  process.env.REPLICA_SECRET = secret;
  process.env.REPLICA_NAMESPACE = namespace;
  let sql: ReturnType<typeof postgres> | undefined;
  try {
    await pg.initialise();
    await pg.start();
    sql = postgres({ host: "127.0.0.1", port, user: "postgres", password: "password",
      database: "postgres", prepare: false, max: 1 });
    const database = sql;
    await database`create table document_replicas (key text primary key, snapshot jsonb not null)`;
    const snapshot: Snapshot = { pathname: "spend/data.json", generation: "generation-test-0001",
      revision: 1, operationId: "operation-test-0001", deleted: false,
      updatedAt: "2026-10-05T00:00:00.000Z",
      payload: { updatedAt: "2026-10-05T00:00:00.000Z", data: {
        expenses: [{ id: "expense-3600", amount: 3600, label: "Хоол 🍜", paid: false }],
        nested: { z: null, a: [1, "2", true] },
      } }, hash: "" };
    snapshot.hash = await hash({ payload: snapshot.payload, deleted: snapshot.deleted });
    const key = replicaKey(namespace, snapshot);
    const request = (method: string, expected = snapshot, action?: string) => handleReplicaRequest(
      new Request("https://replica.test/api/storage", { method,
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ namespace, snapshot: expected, action }),
      }), () => database);
    const seed = async (value: unknown) => {
      await database`delete from document_replicas`;
      await database`insert into document_replicas (key, snapshot) values (${key}, ${database.json(value as postgres.JSONValue)})`;
    };
    const stored = async () => (await database`select snapshot, jsonb_typeof(snapshot) as kind from document_replicas where key = ${key}`)[0];

    await t.test("new writes store an object and read back the exact snapshot", async () => {
      const response = await request("PUT");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), snapshot);
      assert.equal((await stored()).kind, "object");
      const read = await request("POST");
      assert.equal(read.status, 200);
      assert.deepEqual(await read.json(), snapshot);
      assert.equal((await request("PUT")).status, 200);
    });

    await t.test("reads recover matching replicas encoded by the old write", async () => {
      await seed(JSON.stringify(snapshot));
      const response = await request("POST");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), snapshot);
    });

    await t.test("retry repairs matching string replicas without changing their revision", async () => {
      await seed(JSON.stringify(snapshot));
      const response = await request("PUT");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), snapshot);
      assert.equal((await stored()).kind, "object");
      assert.deepEqual((await stored()).snapshot, snapshot);
    });

    for (const value of [
      { ...snapshot, payload: { amount: 999 } },
      JSON.stringify({ ...snapshot, payload: { amount: 999 } }),
      JSON.stringify({ ...snapshot, updatedAt: "2026-10-05T01:00:00.000Z" }),
      "invalid-json",
    ]) {
      await t.test(`conflicting ${typeof value} replicas remain untouched`, async () => {
        await seed(value);
        for (const method of ["PUT", "POST"]) {
          const response = await request(method);
          assert.equal(response.status, 409);
          assert.deepEqual(await response.json(), { error: "replica_conflict" });
        }
        assert.deepEqual((await stored()).snapshot, value);
      });
    }

    await t.test("missing replicas remain missing and tombstones round-trip", async () => {
      await database`delete from document_replicas`;
      assert.equal((await request("POST")).status, 404);
      const tombstone = { ...snapshot, revision: 2, deleted: true, payload: null,
        operationId: "operation-delete-0001", hash: await hash({ payload: null, deleted: true }) };
      assert.equal((await request("PUT", tombstone)).status, 200);
      assert.deepEqual(await (await request("POST", tombstone)).json(), tombstone);
    });
    await t.test("verified handover copies replicate without sending invalidations", async () => {
      const backup = { ...snapshot, pathname: `spend/bank-switch/${await hash(snapshot.payload)}/data.json` };
      assert.equal((await request("PUT", backup)).status, 200);
      assert.deepEqual(await (await request("POST", backup)).json(), backup);
      assert.equal((await request("POST", backup, "effects")).status, 200);
    });
    for (const module of ["korean", "notes", "movies", "fasting"]) {
      await t.test(`previously accepted ${module} replicas can finish without broadcasting changes`, async () => {
        const payload = { data: { entries: [] } };
        const retired = { ...snapshot, pathname: `${module}/data.json`, payload,
          hash: await hash({ payload, deleted: false }) };
        assert.equal((await request("PUT", retired)).status, 200);
        assert.deepEqual(await (await request("POST", retired)).json(), retired);
        const effects = await request("POST", retired, "effects");
        assert.equal(effects.status, 200);
        assert.deepEqual(await effects.json(), { ok: true });
        assert.equal((await request("POST", { ...retired, hash: "invalid" }, "effects")).status, 400);
      });
    }
  } finally {
    if (sql) await sql.end();
    await pg.stop();
    await rm(directory, { recursive: true, force: true });
    if (previousSecret === undefined) delete process.env.REPLICA_SECRET;
    else process.env.REPLICA_SECRET = previousSecret;
    if (previousNamespace === undefined) delete process.env.REPLICA_NAMESPACE;
    else process.env.REPLICA_NAMESPACE = previousNamespace;
  }
});
