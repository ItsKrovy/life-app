import test from "node:test";
import assert from "node:assert/strict";
import { handleKorean } from "@/routes/api/korean/operation";
import { normalizeGrades } from "./types";

test("Android grade saves and deletes exclude legacy practice and reject stale edits", async () => {
  const keys = ["DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET", "MOBILE_SECRET"];
  const oldEnv = keys.map(key => process.env[key]);
  const originalFetch = globalThis.fetch;
  process.env.DOCUMENT_STORAGE = "coordinator";
  process.env.COORDINATOR_URL = "https://coordinator.test";
  process.env.COORDINATOR_SECRET = "fixture";
  process.env.MOBILE_SECRET = "fixture-mobile";
  const data = normalizeGrades({ updatedAt: "2026-10-27T12:00:00Z", grades: [] });
  const legacy = { ...data, practice: { exercises: [{ number: 5, prompt: "I need bread.", answer: "빵이 필요해요" }] } };
  let snapshot = { pathname: "korean/data.json", generation: "fixture", revision: 1, deleted: false, updatedAt: data.updatedAt, payload: { updatedAt: data.updatedAt, data: legacy } };
  const commits: { operationId: string; expected: { generation: string; revision: number } }[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(String(url)).origin, "https://coordinator.test");
    if (init?.method === "POST") {
      const commit = JSON.parse(String(init.body));
      assert.deepEqual(commit.expected, { generation: snapshot.generation, revision: snapshot.revision });
      assert.equal(commit.pathname, "korean/data.json");
      commits.push(commit);
      snapshot = { ...snapshot, ...commit, revision: snapshot.revision + 1 };
    }
    return Response.json({ snapshot });
  };
  const request = (action: string, updatedAt: string) => handleKorean(new Request("https://life.test/api/korean/operation", {
    method: "POST", headers: { "x-mobile-secret": "fixture-mobile" },
    body: JSON.stringify({ action, updatedAt, grade: { week: "2026-10-27", score: 18, total: 20, notes: "Weekly score" } }),
  }));
  try {
    const saved = await request("save", data.updatedAt);
    assert.equal(saved.status, 200);
    const savedBody = await saved.json();
    assert.equal(savedBody.data.grades.length, 1);
    assert.equal("practice" in savedBody.data, false);
    assert.equal("practice" in snapshot.payload.data, false);
    const stale = await request("delete", data.updatedAt);
    assert.equal(stale.status, 409);
    assert.equal(commits.length, 1);
    const deleted = await request("delete", savedBody.data.updatedAt);
    assert.equal(deleted.status, 200);
    const deletedBody = await deleted.json();
    assert.deepEqual(deletedBody.data.grades, []);
    assert.equal("practice" in deletedBody.data, false);
    assert.equal(new Set(commits.map(commit => commit.operationId)).size, 2);
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => { if (oldEnv[index] === undefined) delete process.env[key]; else process.env[key] = oldEnv[index]; });
  }
});
