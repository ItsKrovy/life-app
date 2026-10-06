import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CATALOG, planActivity } from "./catalog";
import { openrouterProvider, providerFailure, ProviderError, validateOutput } from "./provider";

test("foreground lesson sends one request and distinguishes quota from rate limits", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "fixture-secret-key";
  const input = {kind:"daily",plan:planActivity("daily",CATALOG.slice(0,3).map(w=>w.id),["concept:hangul","concept:copula"])};
  let calls = 0;
  try {
    globalThis.fetch = async (_url, options) => {
      assert.equal(_url, "https://openrouter.ai/api/v1/chat/completions");
      calls++;
      const body = JSON.parse(options!.body as string);
      assert.equal(body.model, "openrouter/free");
      assert.equal(body.provider.max_price.prompt, 0);
      assert.equal(body.provider.max_price.completion, 0);
      assert.equal(body.response_format.type, "json_schema");
      assert.equal(body.messages[0].role, "system");
      assert.ok(options!.signal);
      return Response.json({error:{code:"insufficient_quota",message:"Quota exhausted for fixture-secret-key"}}, {status:429,headers:{"x-request-id":"quota-request"}});
    };
    await assert.rejects(openrouterProvider.create("openrouter/free", input, "fixture-request"), error => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.code, "quota");
      assert.equal(error.requestId, "quota-request");
      assert.ok(!error.detail?.includes(process.env.OPENROUTER_API_KEY!));
      return true;
    });
    assert.equal(calls, 1);
    globalThis.fetch = async () => Response.json({error:{code:"rate_limit_exceeded",message:"Slow down"}}, {status:429,headers:{"retry-after":"12"}});
    await assert.rejects(openrouterProvider.create("openrouter/free", input, "fixture-request"), error => error instanceof ProviderError && error.code==="rate_limit" && error.retrySeconds===12);
    globalThis.fetch = async () => Response.json({error:{code:"model_not_found",message:"Model unavailable"}}, {status:400});
    await assert.rejects(openrouterProvider.create("openrouter/free", input, "fixture-request"), error => error instanceof ProviderError && error.code==="model_unavailable");
    globalThis.fetch = async () => Response.json({error:{message:"You have no credits remaining. Add credits to continue using the API."}}, {status:429});
    await assert.rejects(openrouterProvider.create("openrouter/free", input, "fixture-request"), error => error instanceof ProviderError && error.code==="quota");
    assert.equal(providerFailure({type:"insufficient_quota"}),"quota");
    assert.equal(providerFailure({code:"credit_balance_exhausted"}),"quota");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey===undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY=originalKey;
  }
});

test("free chat completions normalize output and usage and reject incomplete results", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "fixture-secret";
  const input = { kind: "daily", plan: planActivity("daily", CATALOG.slice(0,3).map(w=>w.id), ["concept:hangul","concept:copula"]) };
  const content = JSON.stringify({
    words: input.plan.content.words.map(w=>({id:w.id,example:w.example,explanation:"A common noun."})),
    questions: input.plan.content.questions.map(q=>({id:q.id,prompt:q.prompt})),
  });
  try {
    globalThis.fetch = async () => Response.json({id:"gen-fixture",choices:[{finish_reason:"stop",message:{content}}],usage:{prompt_tokens:100,completion_tokens:200}});
    const {response} = await openrouterProvider.create("openrouter/free",input,"request");
    assert.equal(response.status,"completed");
    assert.deepEqual(response.usage,{input_tokens:100,output_tokens:200});
    assert.equal(validateOutput(response,input).content?.words.length,3);
    globalThis.fetch = async () => Response.json({id:"gen-truncated",choices:[{finish_reason:"length",message:{content}}]});
    const truncated = await openrouterProvider.create("openrouter/free",input,"request");
    assert.throws(()=>validateOutput(truncated.response,input),error=>error instanceof ProviderError && error.code==="invalid_output");
    globalThis.fetch = async () => Response.json({error:{message:"Credit limit reached"}},{status:402});
    await assert.rejects(openrouterProvider.create("openrouter/free",input,"request"),error=>error instanceof ProviderError && error.code==="quota");
    globalThis.fetch = async () => { throw new TypeError("Network interrupted"); };
    await assert.rejects(openrouterProvider.create("openrouter/free",input,"request"),error=>error instanceof ProviderError && error.code==="unknown");
    await assert.rejects(openrouterProvider.retrieve("legacy-openai-response"),error=>error instanceof ProviderError && error.code==="model_unavailable");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey===undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY=originalKey;
  }
});
