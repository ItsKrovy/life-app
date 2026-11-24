import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import test from "node:test";
import { authenticateReleaseRequest } from "./http";

test("release webhook authenticates the exact body and rejects stale or modified requests", async () => {
  const secret = "fixture-secret-of-adequate-length";
  const timestamp = 1795555200;
  const body = JSON.stringify({ version: "0.1.7", runId: "12" });
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const request = (content = body) => new Request("https://example.test/api/releases/notify", {
    method: "POST", body: content,
    headers: { "x-life-release-timestamp": String(timestamp), "x-life-release-signature": signature },
  });
  assert.equal((await authenticateReleaseRequest(request(), secret, timestamp + 30))?.toString(), body);
  assert.equal(await authenticateReleaseRequest(request(), secret, timestamp + 301), null);
  assert.equal(await authenticateReleaseRequest(request(body + " "), secret, timestamp), null);
  await assert.rejects(authenticateReleaseRequest(request("x".repeat(1025)), secret, timestamp), /size limit/);
});
