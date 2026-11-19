import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { reportConfig } from "./config";
import { DeliveryError } from "./delivery";
import { fixtureOverview, fixtureSources } from "./fixtures.test-helpers";
import { processReport, type PipelineDependencies } from "./pipeline";
import { newReport, ReportRateLimit, ReportRepository } from "./repository";
import { FINANCE_REPORT_SCHEMA_SQL } from "./schema";
import { AiBudgetLedger, usageEstimate } from "./budget";

test("finance jobs use real Postgres leases, checkpoints, frozen payloads and webhook recovery", async t => {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const port = address.port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  const directory = await mkdtemp(join(tmpdir(), "life-finance-report-test-"));
  const pg = new EmbeddedPostgres({ databaseDir: join(directory, "db"), port, persistent: false, onLog: () => {}, onError: () => {} });
  let sql: ReturnType<typeof postgres> | undefined;
  try {
    await pg.initialise(); await pg.start();
    sql = postgres({ host: "127.0.0.1", port, user: "postgres", password: "password", database: "postgres", prepare: false, max: 4 });
    await sql.unsafe(FINANCE_REPORT_SCHEMA_SQL);
    const repo = new ReportRepository(sql), config = reportConfig({});
    let instant = new Date("2026-11-09T01:00:00Z"), reads = 0, generates = 0, sends = 0;
    const deps: PipelineDependencies = {
      now: () => instant,
      read: async () => { reads++; return fixtureSources(); },
      generate: async facts => { generates++; return { overview: fixtureOverview(facts), usage: { input_tokens: 10 } }; },
      send: async () => { sends++; return "email-success"; },
    };
    await t.test("concurrent manual requests share one row and one execution", async () => {
      const jobs = await Promise.all(Array.from({ length: 6 }, () => repo.manual(config, "same-request-0001", instant)));
      assert.equal(new Set(jobs.map(r => r.id)).size, 1);
      await Promise.all(jobs.map(r => processReport(repo, r.id, false, deps)));
      assert.equal(reads, 1); assert.equal(generates, 1); assert.equal(sends, 1);
      assert.equal((await repo.get(jobs[0]!.id))!.deliveryStatus, "accepted");
    });
    await t.test("manual identity never suppresses scheduling; concurrent cron and missed weeks catch up", async () => {
      await Promise.all([repo.schedule(config, instant), repo.schedule(config, instant)]);
      assert.equal((await repo.status(100)).filter(r => r.kind === "scheduled").length, 1);
      instant = new Date("2026-11-24T01:00:00Z");
      await repo.schedule(config, instant);
      const starts = (await repo.status(100)).filter(r => r.kind === "scheduled").map(r => r.period.start).sort();
      assert.deepEqual(starts, ["2026-11-02", "2026-11-09", "2026-11-16"]);
    });
    await t.test("expired worker is fenced and uncertain send resumes its exact frozen payload", async () => {
      const job = await repo.manual(config, "retry-request-0001", instant);
      const first = await repo.claim(job.id, instant); assert.ok(first);
      instant = new Date(instant.getTime() + 6 * 60000);
      const second = await repo.claim(job.id, instant); assert.ok(second);
      await assert.rejects(repo.save(first), /report_lease_lost/);
      second.leaseUntil = null;
      second.model = "gpt-6-astra";
      await repo.save(second);
      let savedBody: unknown;
      await processReport(repo, job.id, true, { ...deps, send: async r => { savedBody = structuredClone(r.rendered); throw new DeliveryError("email_response_unknown", true, true); } });
      const beforeReads = reads, beforeGenerates = generates;
      assert.equal((await repo.get(job.id))!.model, "gpt-6.2-sol");
      instant = new Date(instant.getTime() + 60000);
      const result = await processReport(repo, job.id, true, { ...deps, send: async r => { assert.deepEqual(r.rendered, savedBody); return "email-retried"; } });
      assert.equal(reads, beforeReads); assert.equal(generates, beforeGenerates); assert.equal(result!.deliveryStatus, "accepted");
    });
    await t.test("unknown acceptance past the provider window cannot send blindly", async () => {
      const job = await repo.manual(config, "unknown-request-0001", instant);
      await processReport(repo, job.id, true, { ...deps, send: async () => { throw new DeliveryError("timeout", true, true); } });
      instant = new Date(instant.getTime() + 24 * 3600000);
      const beforeSends = sends;
      const result = await processReport(repo, job.id, true, deps);
      assert.equal(result!.lastError, "provider_reconciliation_required"); assert.equal(sends, beforeSends);
    });
    await t.test("webhook-before-response, replay and event reordering preserve delivery state", async () => {
      const job = await repo.manual(config, "webhook-request-0001", instant);
      await processReport(repo, job.id, true, { ...deps, send: async run => {
        await repo.event({ id: "delivered-event", emailId: "email-webhook", type: "email.delivered", at: instant.toISOString(), reportId: run.id });
        return "email-webhook";
      } });
      assert.equal((await repo.get(job.id))!.deliveryStatus, "delivered");
      await repo.event({ id: "delivered-event", emailId: "email-webhook", type: "email.delivered", at: instant.toISOString(), reportId: job.id });
      await repo.event({ id: "sent-late", emailId: "email-webhook", type: "email.sent", at: instant.toISOString(), reportId: job.id });
      assert.equal((await repo.get(job.id))!.deliveryStatus, "delivered");
      await repo.event({ id: "bounce-event", emailId: "email-webhook", type: "email.bounced", at: instant.toISOString(), reportId: job.id });
      assert.equal((await repo.get(job.id))!.deliveryStatus, "bounced");
    });
    await t.test("a later rate-limit rejection never resets a previous uncertain provider window", async () => {
      const job = await repo.manual({ ...config, recipient: "timeout-window@example.test" }, "timeout-window-request", instant);
      await processReport(repo, job.id, true, { ...deps, send: async () => { throw new DeliveryError("timeout", true, true); } });
      const first = (await repo.get(job.id))!.firstSendAttemptAt;
      instant = new Date(instant.getTime() + 60000);
      await processReport(repo, job.id, true, { ...deps, send: async () => { throw new DeliveryError("email_http_429", false, true); } });
      assert.equal((await repo.get(job.id))!.firstSendAttemptAt, first);
      instant = new Date(instant.getTime() + 24 * 3600000);
      const before = sends;
      const result = await processReport(repo, job.id, true, deps);
      assert.equal(result!.lastError, "provider_reconciliation_required"); assert.equal(sends, before);
    });
    await t.test("AI failures retain facts and send a factual report after the deadline", async () => {
      const job = await repo.manual(config, "ai-failure-request-0001", instant);
      const failAi = { ...deps, generate: async () => { throw new Error("AI unavailable"); } };
      await processReport(repo, job.id, true, failAi);
      assert.ok((await repo.get(job.id))!.facts);
      instant = new Date(instant.getTime() + 25 * 3600000);
      const result = await processReport(repo, job.id, true, failAi);
      assert.equal(result!.generationStatus, "factual_only"); assert.equal(result!.deliveryStatus, "accepted");
      assert.ok(result!.rendered!.text.includes("AI overview unavailable"));
    });
    await t.test("retention preserves delivery dedupe identities and request limits are durable", async () => {
      const job = await repo.manual(config, "retention-request-0001", instant);
      await processReport(repo, job.id, true, deps);
      await repo.purgeContents(new Date(instant.getTime() + 1));
      assert.equal((await repo.get(job.id))!.facts, null);
      const same = await repo.manual(config, "retention-request-0001", instant); assert.equal(same.id, job.id);
      await repo.manual(config, "rate-request-0002", instant);
      await repo.manual(config, "rate-request-0003", instant);
      await assert.rejects(repo.manual(config, "rate-request-0004", instant), e => e instanceof ReportRateLimit);
    });
    await t.test("explicit correction creates one labeled revision and leaves the original frozen", async () => {
      const original = (await repo.status(100)).find(r => r.kind === "scheduled")!;
      const revision = await repo.corrected(config, original.id, "correction-request-0001", instant);
      assert.ok(revision); assert.equal(revision.revision, 2); assert.equal(revision.dedupeKey, original.dedupeKey);
      const repeated = await repo.corrected(config, original.id, "correction-request-0001", instant);
      assert.equal(repeated!.id, revision.id);
      const sent = await processReport(repo, revision.id, true, deps);
      assert.ok(sent!.rendered!.subject.startsWith("Corrected ·"));
      assert.equal((await repo.get(original.id))!.revision, 1);
    });
    await t.test("monthly AI reservations prevent concurrent overspend and retain uncertain costs", async () => {
      const budget = new AiBudgetLedger(sql!);
      const model = "gpt-6.2-sol";
      await assert.rejects(budget.reserve("gpt-6-astra", 400000, 1000000, instant), /ai_budget_model_unpriced/);
      const requests = await Promise.allSettled(Array.from({ length: 3 }, () => budget.reserve(model, 400000, 1000000, instant)));
      assert.equal(requests.filter(r => r.status === "fulfilled").length, 2);
      const id = (requests.find(r => r.status === "fulfilled") as PromiseFulfilledResult<string>).value;
      await budget.settle(id, usageEstimate({ input_tokens: 2000, output_tokens: 1000 }), { input_tokens: 2000, output_tokens: 1000 });
      assert.equal((await budget.summary(instant)).conservativeSpentAndReservedUsd, 0.435);
      await budget.reserve(model, 400000, 1000000, instant);
      await assert.rejects(budget.reserve(model, 400000, 1000000, instant), /monthly_budget_exhausted/);
      await budget.reserve(model, 400000, 1000000, new Date("2027-01-01T00:00:00Z"));
    });
    assert.equal(newReport(config, "manual", instant, "test").period.cutoff, instant.toISOString());
  } finally { if (sql) await sql.end(); await pg.stop().catch(() => {}); await rm(directory, { recursive: true, force: true }); }
});
