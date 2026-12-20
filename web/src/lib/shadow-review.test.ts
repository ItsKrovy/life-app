import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultAppData } from "../modules/spend/types";
import { reviewPilotWorkspace } from "./shadow-review";

const now = new Date("2026-01-05T03:00:00.000Z");
const debit = {
  message: "000*****00 has been debited with 7,890.25. Date: 2026-01-01. Remarks: FICTIONAL CAFE Balance: 987,654.32,",
  date: "2026-01-01", timestamp: "2026-01-01T04:00:00Z", credited: false, amountMinor: 789025, balanceMinor: 98765432,
};
const credit = {
  message: "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26.",
  date: "2026-01-02", timestamp: "2026-01-02T04:00:00Z", credited: true, amountMinor: 123401, balanceMinor: 321504,
};

test("unlocked review reproduces Android minor units, rejects altered observations, and handles late SMS", () => {
  const rows: [string, string][] = [["spend/data.json", JSON.stringify({ data: createDefaultAppData() })]];
  const replay = (...receipts: unknown[]) => reviewPilotWorkspace(rows, now, receipts)!;
  const first = replay(debit, credit);
  assert.equal(first.evidence, replay(debit, credit, debit).evidence);
  const [ledger] = JSON.parse(replay(credit, debit).evidence);
  assert.deepEqual(ledger.map((entry: unknown[]) => entry.slice(3)), [[123401, 321504], [789025, 98765432]]);
  assert.throws(() => replay({ ...debit, balanceMinor: 0 }), /invalid_shadow/);
  assert.throws(() => replay({ ...debit, credited: true }), /invalid_shadow/);
  assert.throws(() => replay({ ...credit, date: "2026-01-03" }), /invalid_shadow/);
});

test("local command previews reuse the existing rules and leave the source and report unchanged", () => {
  const rows: [string, string][] = [["spend/data.json", JSON.stringify(createDefaultAppData())]];
  const run = (command = "") => reviewPilotWorkspace(rows, now, [], command)!;
  const initial = run();
  assert.match(run("99").summary, /00 expense/);
  assert.match(run("expense 42.02 food").summary, /42.02/);
  assert.match(run("disable expense").summary, /унтраалттай/);
  assert.match(run("11").summary, /асаалттай/);
  for (const invalid of ["00 -1 food", "00 1.234 food", "bill unknown", "01 100", "11 xyz", "02 200"]) {
    assert.throws(() => run(invalid), /invalid_command/);
  }
  assert.equal(initial.evidence, run().evidence);
  assert.equal(reviewPilotWorkspace([], now, []), null);
});
