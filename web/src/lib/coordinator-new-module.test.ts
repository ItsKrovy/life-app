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
    for (const path of ["korean/data.json", "notes/data.json", "movies/data.json", "fasting/data.json"]) {
      await assert.rejects(readCoordinated(path), /not registered/);
    }
    assert.equal(requests.length, 3);
    for (const newPath of [
      "finance/data.json", "gaming/data.json", "ai/data.json",
      "electricity/data.json", "quick-command/data.json", "life-inbox/data.json",
    ]) {
      const missing = await readCoordinated(newPath);
      assert.equal(missing.deleted, true);
      const { pathname, expected, payload, deleted, source } = JSON.parse(requests.at(-1)!.body!);
      assert.deepEqual(
        { pathname, expected, payload, deleted, source },
        { pathname: newPath, expected: null, payload: null, deleted: true, source: "system" },
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (oldUrl === undefined) delete process.env.COORDINATOR_URL; else process.env.COORDINATOR_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.COORDINATOR_SECRET; else process.env.COORDINATOR_SECRET = oldSecret;
  }
});
