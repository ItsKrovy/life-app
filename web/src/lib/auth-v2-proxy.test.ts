import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { proxySecurityV2 } from "./auth-v2-proxy.server";
import { V2_ACCESS_COOKIE } from "./auth-v2.server";

test("vault proxy allows only authenticated issuer paths and same-origin creation", async () => {
  const hub = "https://hub.invalid", issuer = "https://issuer.invalid";
  const settings = {
    LIFE_AUTH_V2_PILOT: "1", LIFE_AUTH_V2_WEB_ORIGIN: hub, LIFE_AUTH_V2_ISSUER_ORIGIN: issuer,
  };
  const previous = Object.keys(settings).map(key => [key, process.env[key]] as const);
  const cookie = V2_ACCESS_COOKIE + "=" + randomBytes(32).toString("base64url");
  try {
    Object.assign(process.env, settings);
    const routes: string[] = [];
    const forward: typeof fetch = async (url, init) => {
      routes.push(init?.method + " " + String(url));
      assert.ok(new Headers(init?.headers).get("cookie") === cookie);
      assert.equal(init?.cache, "no-store");
      assert.equal(init?.redirect, "error");
      return Response.json({ ok: true });
    };
    async function request(action: string, origin?: string) {
      const headers = new Headers({ Cookie: cookie + "; unrelated=discard" });
      if (origin) {
        headers.set("Content-Type", "application/json");
        headers.set("Origin", origin);
      }
      const result = await proxySecurityV2(new Request(hub + "/api/security-v2/" + action, {
        headers, ...(origin && { method: "POST", body: "{}" }),
      }), action, forward);
      assert.equal(result.headers.get("cache-control"), "no-store");
      return result.status;
    }
    assert.equal(await request("vault"), 200);
    assert.equal(await request("vault/create", hub), 200);
    assert.equal(await request("vault/create", "https://other.invalid"), 403);
    assert.equal(await request("vault/create"), 404);
    assert.equal(await request("vault", hub), 404);
    assert.equal(await request("vault/reset", hub), 404);
    assert.deepEqual(routes, ["GET " + issuer + "/api/web/vault", "POST " + issuer + "/api/web/vault/create"]);
    for (const action of ["device/resume/start", "device/resume/finish", "device/forget/start", "device/forget/finish"]) {
      assert.equal(await request(action, hub), 200);
      assert.equal(await request(action, "https://other.invalid"), 403);
      assert.equal(await request(action), 404);
    }
    assert.equal(await request("device/trust", hub), 404);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
