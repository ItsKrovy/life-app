import assert from "node:assert/strict";
import { test } from "node:test";
import { readReportSources } from "./sources";
import { fixtureSources } from "./fixtures.test-helpers";
import type { StoredDocument } from "../db/storage";

const row = (payload: unknown, revision = 1): StoredDocument => ({ payload, updatedAt: new Date("2026-11-07T00:00:00Z"), version: { generation: "test", revision } });
test("read failures and missing spend never become zero spending", async () => {
  await assert.rejects(readReportSources(async () => { throw new Error("network failed"); }), /network failed/);
  await assert.rejects(readReportSources(async () => null), /finance_source_unavailable/);
  await assert.rejects(readReportSources(async () => row({})), /finance_source_unavailable/);
});
test("missing and deleted optional sources retain their metadata instead of default savings balances", async () => {
  const s = fixtureSources();
  const result = await readReportSources(async path => path === "spend/data.json" ? row({ data: s.spend }) : path === "state/planner.json" ? { ...row(null), deleted: true } : null);
  assert.equal(result.savings, null); assert.equal(result.bills, null);
  assert.equal(result.sources[1]!.status, "deleted"); assert.equal(result.sources[2]!.status, "missing");
});
test("source revision changes cause bounded snapshot retries", async () => {
  const s = fixtureSources(); let calls = 0;
  await assert.rejects(readReportSources(async path => {
    calls++;
    return path === "spend/data.json" ? row({ data: s.spend }, calls) : null;
  }), /finance_sources_changed_during_read/);
  assert.equal(calls, 18);
});
