import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopRequest, handleDesktopMobile } from "./service.server";
import type { Snapshot } from "@/lib/storage-protocol";
test("PC credentials, sanitized reads, durable claims, cancellation, and conflict retry", async (t) => {
  const originalFetch = globalThis.fetch;
  const keys = ["DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET"];
  const old = keys.map(key => process.env[key]);
  process.env.DOCUMENT_STORAGE = "coordinator";
  process.env.COORDINATOR_URL = "https://coordinator.example";
  process.env.COORDINATOR_SECRET = "test";
  let head: Snapshot | null = null;
  let conflict = false;
  let commits = 0;
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/commit")) return Response.json({ snapshot:head });
    const input = JSON.parse(init!.body as string);
    if (conflict) { conflict = false; return Response.json({ error:"revision_conflict" }, { status:409 }); }
    if (head && (input.expected?.generation !== head.generation || input.expected?.revision !== head.revision)) return Response.json({ error:"revision_conflict" }, { status:409 });
    commits++;
    head = { ...input, generation:"test-generation", revision:(head?.revision ?? 0) + 1, hash:"test" };
    return Response.json({ snapshot:head });
  };
  const deviceId = "pc-1234567890123456", token = "a".repeat(64);
  try {
    assert.deepEqual((await desktopRequest({ action:"read" }, null)).devices, []);
    assert.equal(commits, 0, "the first read does not create a document or broadcast");
    await desktopRequest({ action:"register", deviceId, token, name:"Home PC", enabled:true }, null);
    const read = await desktopRequest({ action:"read" }, null);
    assert.equal(read.devices[0].name, "Home PC");
    assert.ok(!JSON.stringify(read).includes("tokenHash"));
    assert.ok(!JSON.stringify(head).includes(token));
    const readCommits = commits;
    await desktopRequest({ action:"read" }, null);
    await desktopRequest({ action:"sync", deviceId }, token);
    assert.equal(commits, readCommits, "reads and sync never echo changes");
    const commandId = "cmd-1234567890123456";
    conflict = true;
    assert.equal((await desktopRequest({ action:"shutdown", deviceId, commandId, requestedAt:Date.now() }, null)).command!.status, "pending");
    await assert.rejects(desktopRequest({ action:"claim", deviceId, commandId }, "wrong"), /credential/);
    await assert.rejects(desktopRequest({ action:"register", deviceId, token:"b".repeat(64), name:"Hijack", enabled:true }, null), /credential/);
    assert.equal((await desktopRequest({ action:"claim", deviceId, commandId }, token)).command!.status, "countdown");
    await desktopRequest({ action:"cancel", deviceId, commandId }, null);
    assert.equal((await desktopRequest({ action:"begin", deviceId, commandId }, token)).execute, false);
    const secondId = "cmd-2234567890123456";
    await desktopRequest({ action:"shutdown", deviceId, commandId:secondId, requestedAt:Date.now() }, null);
    await desktopRequest({ action:"claim", deviceId, commandId:secondId }, token);
    clock += 30_000;
    const attempts = await Promise.all([
      desktopRequest({ action:"begin", deviceId, commandId:secondId }, token),
      desktopRequest({ action:"begin", deviceId, commandId:secondId }, token),
    ]);
    assert.equal(attempts.filter(a => a.execute).length, 1, "concurrent/replayed begin requests grant execution once");
    assert.equal((await desktopRequest({ action:"begin", deviceId, commandId:secondId }, token)).execute, false, "lost phone/PC response never grants execution again");
    await desktopRequest({ action:"accepted", deviceId, commandId:secondId }, token);
    await desktopRequest({ action:"register", deviceId, token, name:"Home PC", enabled:false }, null);
    await assert.rejects(desktopRequest({ action:"shutdown", deviceId, commandId:"cmd-3234567890123456", requestedAt:Date.now() }, null), /disabled/);
    assert.equal((await handleDesktopMobile(new Request("https://life.example/api/kotlin?module=desktop", { method:"POST", headers:{ origin:"https://evil.example" }, body:'{"action":"read"}' }))).status, 401);
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; });
  }
});
