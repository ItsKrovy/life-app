import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionToken } from "../auth";
import { authorizeReports, dispatchReports, requestOverview } from "./http";
import { reportConfig } from "./config";

test("finance routes enforce sessions, same-origin browser writes, and validated mobile secrets", async () => {
  const keys = ["APP_PASSWORD", "MOBILE_SECRET", "FINANCE_REPORTS_ENABLED", "CRON_SECRET", "X_CRON_SECRET"];
  const previous = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  Object.assign(process.env, { APP_PASSWORD: "test-password", MOBILE_SECRET: "test-mobile", FINANCE_REPORTS_ENABLED: "false", CRON_SECRET: "test-cron", X_CRON_SECRET: "" });
  try {
    const cookie = `life_session=${await createSessionToken("test-password")}`;
    const request = (headers: Record<string, string> = {}, method = "POST") => new Request("https://life.test/api/reports/request", { method, headers });
    assert.equal((await authorizeReports(request()))!.status, 401);
    assert.equal((await authorizeReports(request({ cookie, origin: "https://other.test" })))!.status, 403);
    assert.equal(await authorizeReports(request({ cookie, origin: "https://life.test" })), null);
    assert.equal(await authorizeReports(request({ "x-mobile-secret": "test-mobile" }), true), null);
    assert.equal((await authorizeReports(request({ "x-mobile-secret": "bad" }), true))!.status, 401);
    assert.equal((await authorizeReports(request({ "x-mobile-secret": "test-mobile" }), false))!.status, 401);
    assert.equal((await requestOverview(request({ cookie, origin: "https://life.test" }))).status, 503);
    assert.equal((await dispatchReports(request({}, "GET"))).status, 401);
    const disabled = await dispatchReports(request({ authorization: "Bearer test-cron" }, "GET"));
    assert.deepEqual(await disabled.json(), { ok: true, enabled: false });
    process.env.APP_PASSWORD = "";
    assert.equal((await authorizeReports(request()))!.status, 503);
    assert.equal(reportConfig({ FINANCE_REPORTS_ENABLED: "true", VERCEL_ENV: "preview" }).enabled, false);
  } finally { for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});
