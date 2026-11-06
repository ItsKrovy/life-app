import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { DeliveryError, providerKey, reconcileReport, sendReport, verifyDeliveryEvent } from "./delivery";
import { newReport } from "./repository";
import { reportConfig } from "./config";
import { calculateReport } from "./calculate";
import { fixtureOverview, fixtureSources } from "./fixtures.test-helpers";
import { reportPeriod } from "./periods";
import { validateOverview } from "./ai";
import { renderReport } from "./render";

test("verified webhook rejects tampering and stale timestamps", () => {
  const now = new Date("2026-11-09T01:00:00Z"), timestamp = String(now.getTime() / 1000);
  const secret = "whsec_" + Buffer.from("test-signing-key").toString("base64");
  const body = JSON.stringify({ type: "email.delivered", created_at: now.toISOString(), data: { email_id: "email-1", tags: { finance_report_id: "report-1" } } });
  const signature = createHmac("sha256", Buffer.from("test-signing-key")).update(`event-1.${timestamp}.${body}`).digest("base64");
  const headers = new Headers({ "svix-id": "event-1", "svix-timestamp": timestamp, "svix-signature": `v2,bad v1,${signature}` });
  assert.equal(verifyDeliveryEvent(body, headers, secret, now).reportId, "report-1");
  assert.throws(() => verifyDeliveryEvent(body + " ", headers, secret, now), /invalid_webhook/);
  assert.throws(() => verifyDeliveryEvent(body, headers, secret, new Date(now.getTime() + 301000)), /invalid_webhook/);
});
test("rendered email escapes labels, contains complete tables and no private raw notes", () => {
  const now = new Date("2026-11-09T01:00:00Z"), s = fixtureSources();
  s.bills!.bills = [{ id: "b", name: '<img src=x onerror="alert(1)">', amount: 3, nextDue: "2026-11-10", category: "Other", frequency: "monthly", anchorDay: 10, paused: false, autopay: false, notes: "private account 123" }];
  const facts = calculateReport(s, reportPeriod("scheduled", now, "Asia/Ulaanbaatar"), now);
  const report = renderReport(facts, fixtureOverview(facts));
  assert.match(report.html, /&lt;img/i); assert.ok(!/<img/i.test(report.html));
  assert.ok(!report.html.includes("private account")); assert.ok(!report.subject.includes("balance"));
  assert.ok(report.text.includes("Three actions")); assert.ok(report.text.includes("Purchase spending"));
  const ai = fixtureOverview(facts); ai.overview[0] = { text: "Spent 999 dollars.", evidenceIds: ["quality"] };
  assert.throws(() => validateOverview(ai, facts), /unsupported_numeric_claim/);
  ai.overview[0] = { text: "Check facts.", evidenceIds: ["made-up"] };
  assert.throws(() => validateOverview(ai, facts), /invalid_evidence/);
});
test("provider retry preserves exact key and payload, distinguishing rejection from uncertain acceptance", async () => {
  const old = process.env.RESEND_API_KEY; process.env.RESEND_API_KEY = "test-key";
  try {
    const run = newReport(reportConfig({}), "manual", new Date(), "stable-request-1");
    run.rendered = { subject: "test", html: "<p>saved</p>", text: "saved" };
    let body: string | null = null;
    const fetcher: typeof fetch = async (_url, init) => {
      assert.equal((init!.headers as Record<string, string>)["Idempotency-Key"], providerKey(run));
      if (body) assert.equal(init!.body, body);
      body = init!.body as string;
      return Response.json({ id: "email-1" });
    };
    assert.equal(await sendReport(run, fetcher), "email-1"); assert.equal(await sendReport(run, fetcher), "email-1");
    await assert.rejects(sendReport(run, async () => { throw new Error("timeout"); }), e => e instanceof DeliveryError && e.uncertain);
    await assert.rejects(sendReport(run, async () => new Response("rejected", { status: 422 })), e => e instanceof DeliveryError && !e.uncertain && !e.transient);
  } finally { if (old === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = old; }
});
test("reconciliation verifies the provider recipient and stable report tag without sending", async () => {
  const old = process.env.RESEND_API_KEY; process.env.RESEND_API_KEY = "test-key";
  try {
    const run = newReport(reportConfig({}), "manual", new Date(), "stable-request-1");
    run.rendered = { subject: "saved subject", html: "saved html", text: "saved text" }; run.providerEmailId = "email-12345";
    const event = await reconcileReport(run, undefined, async (_url, init) => {
      assert.equal(init!.method, undefined);
      return Response.json({ id: run.providerEmailId, to: [run.recipient], subject: run.rendered!.subject, tags: [{ name: "finance_report_id", value: run.id }], last_event: "delivered" });
    });
    assert.equal(event.type, "email.delivered");
    await assert.rejects(reconcileReport(run, undefined, async () => Response.json({ id: run.providerEmailId, to: ["someone-else@example.test"] })), /reconciliation_mismatch/);
  } finally { if (old === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = old; }
});
