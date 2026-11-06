import assert from "node:assert/strict";
import { test } from "node:test";
import { generateOverview, overviewRequest, validateOverview } from "./ai";
import { calculateReport } from "./calculate";
import { expense, fixtureOverview, fixtureSources } from "./fixtures.test-helpers";
import { reportPeriod } from "./periods";

test("Responses requests contain only allowlisted evidence, disable storage, and validate completed output", async () => {
  const previous = process.env.OPENAI_API_KEY; process.env.OPENAI_API_KEY = " test-key ";
  try {
    const sources = fixtureSources(); sources.spend.expenses = [expense("raw-receipt-id", "2026-11-03", 42)];
    sources.savings!.accountNumber = "private-account-123";
    const now = new Date("2026-11-09T01:00:00Z"), facts = calculateReport(sources, reportPeriod("scheduled", now, "Asia/Ulaanbaatar"), now);
    const fetcher: typeof fetch = async (_url, init) => {
      const body = JSON.parse(init!.body as string);
      assert.equal(body.store, false); assert.equal(body.text.format.type, "json_schema"); assert.equal(body.text.format.strict, true);
      assert.equal((init!.headers as Record<string, string>).Authorization, "Bearer test-key");
      for (const privateValue of ["raw-receipt-id", "private merchant note", "private-account-123"]) assert.ok(!body.input.includes(privateValue));
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(fixtureOverview(facts)) }] }], usage: { input_tokens: 123, output_tokens: 50, total_tokens: 173, output_tokens_details: { reasoning_tokens: 10 } } });
    };
    const result = await generateOverview(facts, "test-model", "English", fetcher);
    assert.equal(result.overview.actions.length, 3); assert.equal(result.usage.total_tokens, 173);
    const request = overviewRequest(facts, "gpt-6-astra", "English");
    assert.equal(request.reasoning!.effort, "high");
    const properties = request.text.format.schema.properties as Record<string, unknown>;
    const pattern = new RegExp((properties.overview as { items: { properties: { text: { pattern: string } } } }).items.properties.text.pattern);
    assert.ok(pattern.test("Purchases fell by {{previous.absoluteChange}}."));
    assert.ok(!pattern.test("Purchases fell by 123 MNT."));
    assert.ok(!pattern.test("Purchases fell by {{comparison.previous}}."));
    const scalar = fixtureOverview(facts);
    scalar.overview = [{ text: "Purchases changed by {{previous.change}}.", evidenceIds: ["comparison.previous"] }];
    assert.ok(validateOverview(scalar, facts).overview[0]!.evidenceIds.includes("previous.change"));
    const composite = fixtureOverview(facts);
    composite.overview = [{ text: "Purchases changed by {{comparison.previous}}.", evidenceIds: ["comparison.previous"] }];
    assert.throws(() => validateOverview(composite, facts), /ai_invalid_metric_reference/);
    await assert.rejects(generateOverview(facts, "test-model", "English", async () => Response.json({ error: { code: "insufficient_quota", message: "private provider detail" } }, { status: 429 })), /ai_http_429_insufficient_quota/);
    await assert.rejects(generateOverview(facts, "test-model", "English", async () => Response.json({ status: "incomplete", output: [] })), /ai_incomplete_response/);
    await assert.rejects(generateOverview(facts, "test-model", "English", async () => Response.json({ status: "completed", output: [{ content: [{ type: "refusal" }] }] })), /ai_refused/);
  } finally { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; }
});
