import assert from "node:assert/strict";
import { test } from "node:test";
import { occurrenceId } from "./calc";
import { matchBillCharge } from "./reserve";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type Bill } from "./types";

const bill: Bill = {
  id: "power", name: "Electricity", amount: 50_000, category: "Utilities",
  frequency: "monthly", nextDue: "2026-11-04", anchorDay: 4,
  paused: false, autopay: false, essential: true, notes: "",
};
const doc = (...bills: Bill[]) => ({ ...createDefaultSubscriptionsData(), bills });
const match = (bills: Bill[], remarks = "MONPAPOS", amount = 50_000) =>
  matchBillCharge(doc(...bills), remarks, amount, "2026-11-04");

test("remarks survive normalization, trim whitespace, and safely default for legacy bills", () => {
  const normalized = normalizeSubscriptionsData(doc(bill, { ...bill, id: "loan", remarks: " MONPAPOS " },
    { ...bill, id: "invalid", remarks: 42 as unknown as string }));
  assert.deepEqual(normalized.bills.map(b => b.remarks), ["", "MONPAPOS", ""]);
});

test("explicit remarks match substrings without case or whitespace sensitivity on any active bill", () => {
  const result = match([{ ...bill, essential: false, remarks: "  MonpaPOS   PAYMENT " }], "POS monpapos payment #123");
  assert.equal(result?.billId, bill.id);
  assert.equal(result?.essential, false);
  assert.equal(result?.matchedBy, "remarks");
  assert.equal(result?.occurrenceId, occurrenceId(bill.id, bill.nextDue));
  assert.equal(match([{ ...bill, remarks: "MONPAPOS", paused: true }]), null);
  assert.equal(match([{ ...bill, essential: false, remarks: "   " }]), null);
});

test("shared remarks pick the closest amount, ahead of due date and essential status", () => {
  const bills = [
    { ...bill, id: "exact", remarks: "MONPAPOS", amount: 60_000, nextDue: "2026-10-04" },
    { ...bill, id: "closest", remarks: "MONPAPOS", amount: 50_000.20, essential: false, nextDue: "2026-12-04" },
    { ...bill, id: "near-date", remarks: "MONPAPOS", amount: 50_000.90 },
  ];
  assert.equal(match(bills, "MONPAPOS", 50_000.25)?.billId, "closest");
  assert.equal(match([...bills].reverse(), "MONPAPOS", 50_000.25)?.billId, "closest");
  assert.equal(match(bills, "MONPAPOS", 60_000)?.billId, "exact");
  const tied = bills.map(b => ({ ...b, amount: 50_000 }));
  assert.equal(match(tied)?.billId, "near-date");
  assert.equal(match([{ ...tied[2], id: "z" }, { ...tied[2], id: "a" }])?.billId, "a");
});

test("explicit remarks take precedence over guessed names and amounts and never fall back when configured text differs", () => {
  const configured = { ...bill, id: "configured", remarks: "MONPAPOS", amount: 80_000, essential: false };
  assert.equal(match([bill, configured], "Electricity MONPAPOS")?.billId, "configured");
  assert.equal(match([{ ...bill, remarks: "OTHER" }], "Electricity"), null);
  assert.equal(match([bill], "Electricity")?.matchedBy, "name");
  assert.equal(match([bill], "SHOP")?.matchedBy, "amount");
  assert.equal(match([bill, { ...bill, id: "second" }], "SHOP"), null);
  assert.equal(match([{ ...bill, nextDue: "2026-12-04" }], "SHOP"), null);
});

test("closest amount compares foreign bills using MNT estimates and ranks unavailable prices last", () => {
  const foreign: Bill = { ...bill, id: "foreign", currency: "USD", amount: 15, remarks: "MONPAPOS" };
  const local: Bill = { ...bill, id: "local", amount: 51_000, remarks: "MONPAPOS" };
  assert.equal(match([foreign, local], "MONPAPOS", 15)?.billId, "local");
  const estimated = { ...foreign, conversion: { convertedAmount: 50_000 } as Bill["conversion"] };
  assert.equal(match([estimated, local])?.billId, "foreign");
  assert.equal(match([foreign])?.billId, "foreign");
});

test("invalid SMS amounts do not match", () => {
  for (const amount of [NaN, Infinity, 0, -1]) {
    assert.equal(match([{ ...bill, remarks: "MONPAPOS" }], "MONPAPOS", amount), null);
  }
});
