import assert from "node:assert/strict";
import { test } from "node:test";
import { refreshDocuments, registerDocumentRefresh, registerSyncCheck } from "./sync-registry";

test("overlapping syncs share document reads and storage checks", async () => {
  let finish!: () => void;
  const response = new Promise<void>(resolve => { finish = resolve; });
  let reads = 0;
  let checks = 0;
  const path = "test/overlapping.json";
  registerDocumentRefresh(path, async () => { reads++; await response; });
  const stopCheck = registerSyncCheck(async () => { checks++; await response; });
  try {
    const first = refreshDocuments([path]);
    const second = refreshDocuments([path]);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(reads, 1);
    assert.equal(checks, 1);
    finish();
    await Promise.all([first, second]);
    await refreshDocuments([path]);
    assert.equal(reads, 2);
    assert.equal(checks, 2);
  } finally { finish(); stopCheck(); }
});

test("a failed document does not prevent health checks or future sync", async () => {
  let reads = 0;
  let checks = 0;
  const path = "test/failure.json";
  registerDocumentRefresh(path, async () => { reads++; throw new Error("offline"); });
  const stopCheck = registerSyncCheck(async () => { checks++; });
  try {
    await refreshDocuments([path]);
    await refreshDocuments([path]);
    assert.equal(reads, 2);
    assert.equal(checks, 2);
    stopCheck();
    await refreshDocuments([path]);
    assert.equal(checks, 2, "unmounted status indicators no longer check storage");
  } finally { stopCheck(); }
});
