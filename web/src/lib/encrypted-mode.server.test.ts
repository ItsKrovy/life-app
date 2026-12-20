import assert from "node:assert/strict";
import test from "node:test";
import { encryptedOnly } from "./encrypted-mode.server";
import { handleEncryptedHub } from "./encrypted-hub.server";

const valid = {
  LIFE_FINANCIAL_MODE: "encrypted-v1", LIFE_AUTH_V2_POLICY: "required",
  LIFE_AUTH_V2_WEB_ORIGIN: "https://hub.example.invalid",
  LIFE_AUTH_V2_ISSUER_ORIGIN: "https://issuer.example.invalid",
  LIFE_AUTH_V2_AUTHORITY: "11111111-2222-4333-8444-555555555555",
};

test("only an explicit, complete encrypted profile can open the vault hub", () => {
  assert.equal(encryptedOnly({}), false);
  assert.equal(encryptedOnly(valid), true);
  for (const override of [
    { LIFE_FINANCIAL_MODE: "" }, { LIFE_FINANCIAL_MODE: "encrypted" }, { LIFE_AUTH_V2_POLICY: "optional" },
    { LIFE_AUTH_V2_WEB_ORIGIN: valid.LIFE_AUTH_V2_ISSUER_ORIGIN }, { LIFE_AUTH_V2_AUTHORITY: "" },
    { LIFE_AUTH_V2_ISSUER_ORIGIN: "http://issuer.example.invalid" },
    { LIFE_AUTH_V2_ISSUER_ORIGIN: "https://issuer.example.invalid/path" },
  ]) assert.throws(() => encryptedOnly({ ...valid, ...override }));
});

test("encrypted hub refuses ordinary writes before consuming request bodies or contacting a provider", async t => {
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  Object.assign(process.env, valid);
  const request = (path: string) => new Request(valid.LIFE_AUTH_V2_WEB_ORIGIN + path, {
    method: "POST", body: "{}", headers: { "Content-Type": "application/json", Origin: valid.LIFE_AUTH_V2_WEB_ORIGIN },
  });
  for (const path of ["/api", "/api/kotlin?module=sms-relay", "/api/kotlin?module=expense-create",
    "/api/reports/request", "/api/reports/retry", "/api/security-v2/shadow-source", "/api/security-v2/machine/issue",
    "/api/security-v2/vault-state", "/_serverFn/arbitrary", "/api/quick-command", "/api/cron"]) {
    const input = request(path);
    const response = await handleEncryptedHub(input);
    assert.equal(response.status, path.endsWith("vault-state") ? 401 : 404, path);
    assert.equal(input.bodyUsed, false, path);
  }
  const unauthenticated = request("/api/security-v2/shadow-sms");
  assert.equal((await handleEncryptedHub(unauthenticated)).status, 401);
  assert.equal(unauthenticated.bodyUsed, false);
});

test("encrypted portal refuses an ordinary issuer and only allows its configured private socket", async () => {
  const env = { ...process.env };
  const previous = globalThis.fetch;
  let status = {};
  try {
    Object.assign(process.env, valid, { LIFE_PUSHER_PRIVATE: "1", PUSHER_CLUSTER: "test1" });
    globalThis.fetch = async input => {
      if (String(input).endsWith("/portal")) return new Response('<a id="open-app" hidden>Life</a>', { headers: { "Content-Type": "text/html" } });
      return Response.json(status);
    };
    const get = (action: string) => handleEncryptedHub(new Request(valid.LIFE_AUTH_V2_WEB_ORIGIN + "/api/security-v2/" + action));
    assert.equal((await get("status")).status, 503);
    status = { encryptedOnly: true, vaultEnabled: true };
    assert.equal((await get("status")).status, 200);
    assert.match(await (await get("portal")).text(), /href="\/workspace"/u);
    const policy = async () => (await get("portal")).headers.get("content-security-policy")!;
    assert.ok((await policy()).includes("connect-src 'self' wss://ws-test1.pusher.com;"));
    process.env.PUSHER_CLUSTER = "test1.example.invalid/path";
    assert.ok((await policy()).includes("connect-src 'self';"));
    process.env.PUSHER_CLUSTER = "test1";
    delete process.env.LIFE_PUSHER_PRIVATE;
    assert.ok((await policy()).includes("connect-src 'self';"));
  } finally {
    globalThis.fetch = previous;
    process.env = env;
  }
});
