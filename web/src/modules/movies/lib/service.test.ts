import { test } from "node:test";
import assert from "node:assert/strict";
import { changeMovies, handleMoviesMobile, readMovies } from "./service.server";
import { RevisionConflict } from "@/lib/coordinator-client";
import type { Snapshot } from "@/lib/storage-protocol";

test("movie writes use the coordinator and reject stale web/mobile edits", async () => {
  const oldFetch = globalThis.fetch;
  const keys = ["DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET", "PUSHER_APP_ID"];
  const env = keys.map(k => process.env[k]);
  process.env.DOCUMENT_STORAGE = "coordinator"; process.env.COORDINATOR_URL = "https://coordinator.example"; process.env.COORDINATOR_SECRET = "fixture"; delete process.env.PUSHER_APP_ID;
  let head: Snapshot | null = null;
  let writes = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).hostname, "coordinator.example");
    if (!init?.body) return Response.json({ snapshot: head });
    const commit = JSON.parse(String(init.body));
    if ((head && commit.expected?.revision !== head.revision) || (!head && commit.expected !== null)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    writes++;
    head = { ...commit, generation: "fixture", revision: (head?.revision ?? 0) + 1, hash: "fixture" };
    return Response.json({ snapshot: head });
  };
  try {
    assert.deepEqual(await readMovies(), { updatedAt: "", items: [] });
    const title = { id: 10, mediaType: "tv" as const, title: "Show", overview: "", posterPath: "", year: "", seasons: [], episodeCount: 1 };
    const first = await changeMovies("", { action: "add", title });
    assert.equal(first.items.length, 1);
    await assert.rejects(changeMovies("", { action: "remove", key: "tv:10" }), RevisionConflict);
    assert.equal(writes, 2, "stale writer does not commit");
    const response = await handleMoviesMobile(new Request("https://app.example/api/kotlin?module=movies", { method: "POST", body: JSON.stringify({ action: "episode", updatedAt: first.updatedAt, key: "tv:10", season: 1, episode: 1, status: "skipped" }) }));
    const result = await response.json();
    assert.equal(result.ok, true); assert.equal(result.data.items[0].episodes["1:1"], "skipped");
    const stale = await handleMoviesMobile(new Request("https://app.example/api/kotlin?module=movies", { method: "POST", body: JSON.stringify({ action: "remove", updatedAt: first.updatedAt, key: "tv:10" }) }));
    assert.equal(stale.status, 409);
    assert.equal((await readMovies()).items.length, 1);
    const browser = await handleMoviesMobile(new Request("https://app.example/api/kotlin?module=movies", { method: "POST", headers: { origin: "https://evil.example" }, body: '{"action":"read"}' }));
    assert.equal(browser.status, 401);
  } finally { globalThis.fetch = oldFetch; keys.forEach((k, i) => { if (env[i] === undefined) delete process.env[k]; else process.env[k] = env[i]; }); }
});
