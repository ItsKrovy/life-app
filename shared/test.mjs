import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

// The same payload is decoded by the Android encrypted-build unit tests.
const file = name => new URL(name, import.meta.url);
const script = await readFile(file("generated/private-snapshot.js"), "utf8");
const engine = runInNewContext(script + "\nLifeWorkspace");
const now = "2026-01-02T17:00:00.000Z";
const spend = JSON.parse(await readFile(file("../security-v2/empty-spend.json"), "utf8"));
const note = 'fixture "тест" </script>';
spend.expenses.push({ id: "sample", amount: 12.25, note, category: "other", date: "2026-01-03", createdAt: now });
const rows = [
  ["spend/data.json", JSON.stringify({ data: spend })],
  ["state/planner.json", JSON.stringify({ settings: {} })],
  ["spend/logs.json", JSON.stringify({ data: { version: 1, entries: [] } })],
  ["notes/data.json", JSON.stringify({ data: { text: "unrelated-note" } })],
];
const project = data => engine.project(JSON.stringify(data), now, "Asia/Ulaanbaatar");
assert.throws(() => project([]));
const text = project(rows);
const result = JSON.parse(text);
assert.equal(result.calendarDate, "2026-01-03");
assert.equal(result.spend.todayTotal, 12.25);
assert.equal(result.spend.transactions[0].note, note);
assert.ok(result.savings && result.bills && result.actionLog);
assert.ok(!text.includes("unrelated-note"));
await mkdir(file("generated-fixtures/"), { recursive: true });
await writeFile(file("generated-fixtures/dashboard.json"), text);
console.log("Shared dashboard fixture passed.");
