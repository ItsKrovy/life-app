import assert from "node:assert/strict";
import { test } from "node:test";
import { isDocumentSignal, PUBLIC_DOCUMENT_CHANNEL, triggerPusher } from "@/lib/pusher";

const change = { pathname: "spend/data.json", operationId: "019d52bd-dd25-78ed-b3ac-bb4dac1ee71e" };

test("the legacy finance channel accepts only document and balance-refresh signals", async () => {
  assert.equal(isDocumentSignal("document-changed", change), true);
  assert.equal(isDocumentSignal("refresh-balance", {}), true);
  for (const [event, payload] of [
    ["expense-added", { addedExpenses: [{ amount: 12_300 }] }],
    ["document-changed", { ...change, balance: 12_300 }],
    ["document-changed", { ...change, pathname: "spend/unknown.json" }],
    ["refresh-balance", { sender: "999001" }],
  ] as const) {
    await assert.rejects(triggerPusher(PUBLIC_DOCUMENT_CHANNEL, event, payload), /only synchronization signals/);
  }
});
