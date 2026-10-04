import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CATALOG, planActivity } from "./catalog";
import { openaiProvider, providerFailure, ProviderError } from "./provider";

test("foreground lesson sends one request and distinguishes quota from rate limits", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "fixture-secret-key";
  const input = {kind:"daily",plan:planActivity("daily",CATALOG.slice(0,3).map(w=>w.id),["concept:hangul","concept:copula"])};
  let calls = 0;
  try {
    globalThis.fetch = async (_url, options) => {
      calls++;
      const body = JSON.parse(options!.body as string);
      assert.equal(body.background, false);
      assert.equal(body.store, false);
      assert.equal(body.reasoning.effort, "low");
      assert.ok(options!.signal);
      return Response.json({error:{code:"insufficient_quota",message:"Quota exhausted for fixture-secret-key"}}, {status:429,headers:{"x-request-id":"quota-request"}});
    };
    await assert.rejects(openaiProvider.create("gpt-6-luna", input, "fixture-request"), error => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.code, "quota");
      assert.equal(error.requestId, "quota-request");
      assert.ok(!error.detail?.includes(process.env.OPENAI_API_KEY!));
      return true;
    });
    assert.equal(calls, 1);
    globalThis.fetch = async () => Response.json({error:{code:"rate_limit_exceeded",message:"Slow down"}}, {status:429,headers:{"retry-after":"12"}});
    await assert.rejects(openaiProvider.create("gpt-6-luna", input, "fixture-request"), error => error instanceof ProviderError && error.code==="rate_limit" && error.retrySeconds===12);
    globalThis.fetch = async () => Response.json({error:{code:"model_not_found",message:"Model unavailable"}}, {status:400});
    await assert.rejects(openaiProvider.create("gpt-6-luna", input, "fixture-request"), error => error instanceof ProviderError && error.code==="model_unavailable");
    globalThis.fetch = async () => Response.json({error:{message:"You have no credits remaining. Add credits to continue using the API."}}, {status:429});
    await assert.rejects(openaiProvider.create("gpt-6-luna", input, "fixture-request"), error => error instanceof ProviderError && error.code==="quota");
    assert.equal(providerFailure({type:"insufficient_quota"}),"quota");
    assert.equal(providerFailure({code:"credit_balance_exhausted"}),"quota");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=originalKey;
  }
});
