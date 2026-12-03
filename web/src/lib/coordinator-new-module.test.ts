import { test } from "node:test";
import assert from "node:assert/strict";
import { readCoordinated } from "./coordinator-client";

test("only new module namespaces can initialize a missing document", async () => {
  const originalFetch = globalThis.fetch;
  const oldUrl = process.env.COORDINATOR_URL;
  const oldSecret = process.env.COORDINATOR_SECRET;
  process.env.COORDINATOR_URL = "https://coordinator.example";
  process.env.COORDINATOR_SECRET = "test";
  const requests: { url: string; body?: string }[] = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), body: init?.body as string | undefined });
    return Response.json({ snapshot: init?.method === "POST" ? { pathname: "status/data.json", deleted: true, revision: 1 } : null });
  };
  try {
    const snapshot = await readCoordinated("status/data.json");
    assert.equal(snapshot.deleted, true);
    const commit = JSON.parse(requests[1].body!);
    assert.equal(commit.expected, null);
    assert.equal(commit.deleted, true);
    await assert.rejects(readCoordinated("spend/data.json"), /not been migrated/);
    assert.equal(requests.length, 3);
    await readCoordinated("korean/data.json");
    assert.equal(JSON.parse(requests[4].body!).pathname, "korean/data.json");
    await readCoordinated("finance/data.json");
    assert.equal(JSON.parse(requests[6].body!).pathname, "finance/data.json");
    await readCoordinated("notes/data.json");
    assert.equal(JSON.parse(requests[8].body!).pathname, "notes/data.json");
    await readCoordinated("fasting/data.json");
    assert.equal(JSON.parse(requests[10].body!).pathname, "fasting/data.json");
    await readCoordinated("gaming/data.json");
    assert.equal(JSON.parse(requests[12].body!).pathname, "gaming/data.json");
    await readCoordinated("ai/data.json");
    assert.equal(JSON.parse(requests[14].body!).pathname, "ai/data.json");
    await readCoordinated("electricity/data.json");
    assert.match(requests[15].url, /pathname=electricity%2Fdata\.json$/);
    const { pathname, expected, payload, deleted, source } = JSON.parse(requests[16].body!);
    assert.deepEqual(
      { pathname, expected, payload, deleted, source },
      { pathname: "electricity/data.json", expected: null, payload: null, deleted: true, source: "system" },
    );
    for (const newPath of ["quick-command/data.json", "life-inbox/data.json"]) {
      const missing = await readCoordinated(newPath);
      assert.equal(missing.deleted, true);
      assert.equal(JSON.parse(requests.at(-1)!.body!).pathname, newPath);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (oldUrl === undefined) delete process.env.COORDINATOR_URL; else process.env.COORDINATOR_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.COORDINATOR_SECRET; else process.env.COORDINATOR_SECRET = oldSecret;
  }
});
