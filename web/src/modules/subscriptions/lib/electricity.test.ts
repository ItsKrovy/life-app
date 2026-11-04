import assert from "node:assert/strict";
import { test } from "node:test";
import { applyElectricityBalance, electricityReceivedAt, electricityStatus, parseElectricitySms } from "./electricity";
import { applyBillEdit } from "./edit";
import { recordPayment } from "./calc";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type Bill } from "./types";

const bill: Bill = { id: "power", name: "Electricity", amount: 50000, currency: "MNT", category: "Utilities",
  frequency: "monthly", nextDue: "2026-10-25", anchorDay: 25, paused: false, autopay: true,
  essential: true, notes: "", electricityAccountCode: "2162264" };
const base = () => ({ ...createDefaultSubscriptionsData(), bills: [bill] });
const receivedAt = new Date("2026-10-17T02:00:00Z");
const instant = new Date("2026-10-18T00:00:00Z");
const balance = { accountCode: "2162264", balance: 6932 };

test("parses both utility replies without mistaking payment account numbers for the balance", () => {
  assert.deepEqual(parseElectricitySms("KOD: 2162264,tulburiin uldegdelgui baina. UBTsTS XK"), { ...balance, balance: 0 });
  assert.deepEqual(parseElectricitySms("KOD: 2162264,uldegdel: 6932MNT baina. Dans: Turiin bank 190034102100001164, Haan bank 770005005034092204, XXB 330004004001135487, Golomt 920015001801009072. UBT"), balance);
  assert.deepEqual(parseElectricitySms(" KOD: 2162264, ULDEGDEL: 6,932.50 MNT baina. UBT "), { ...balance, balance: 6932.5 });
  for (const text of ["KOD: 2162264,uldegdel: -1MNT baina.", "KOD: 2162264,uldegdel: 6,93MNT baina.",
    "KOD: 2162264,uldegdel: NaNMNT baina.", "KOD: 2162264, error. Dans: 6932", "bank debited 6932"]) {
    assert.equal(parseElectricitySms(text), null, text);
  }
});

test("accepts original receive timestamps and rejects missing, ambiguous, invalid or future times", () => {
  for (const value of [receivedAt.toISOString(), String(receivedAt.getTime()), String(receivedAt.getTime() / 1000)]) {
    assert.equal(electricityReceivedAt(value, instant)?.toISOString(), receivedAt.toISOString());
  }
  for (const value of [undefined, "", "tomorrow", "2026-10-17T10:00:00", "2027-01-01T00:00:00Z"]) {
    assert.equal(electricityReceivedAt(value, instant), null);
  }
});

test("no-balance replies preserve the estimate and schedule; a positive reply prices only its unpaid month", () => {
  const empty = applyElectricityBalance(base(), { ...balance, balance: 0 }, receivedAt, instant);
  assert.equal(empty.data.bills[0].amount, bill.amount);
  assert.equal(empty.data.bills[0].nextDue, bill.nextDue);
  assert.equal(empty.data.payments.length, 0);
  assert.match(electricityStatus(empty.data.bills[0])!, /No outstanding balance/);
  const positive = applyElectricityBalance(empty.data, balance, new Date(receivedAt.getTime() + 1000), instant);
  assert.equal(positive.updatedBill, true);
  assert.equal(positive.data.bills[0].amount, 6932);
  assert.equal(positive.data.bills[0].nextDue, bill.nextDue);
  assert.equal(positive.data.bills[0].autopay, true);
  assert.equal(positive.data.payments.length, 0);
  assert.equal(positive.data.bills[0].electricityReading?.dueDate, bill.nextDue);
  assert.match(electricityStatus(positive.data.bills[0])!, /Outstanding balance from SMS/);
});

test("retries, out-of-order deliveries and old replies after payment do not rewrite a new occurrence", () => {
  const first = applyElectricityBalance(base(), balance, receivedAt, instant);
  const repeat = applyElectricityBalance(first.data, balance, receivedAt, instant);
  assert.equal(repeat.duplicate, true);
  assert.equal(repeat.data, first.data);
  const older = applyElectricityBalance(first.data, { ...balance, balance: 0 }, new Date(receivedAt.getTime() - 1000), instant);
  assert.equal(older.data, first.data);
  const paid = recordPayment(first.data, bill.id, 6932, "2026-10-25", bill.nextDue);
  const late = applyElectricityBalance(paid, { ...balance, balance: 8000 }, new Date("2026-10-24T02:00:00Z"), instant);
  assert.equal(late.updatedBill, false);
  assert.equal(late.data.bills[0].nextDue, "2026-11-25");
  assert.equal(late.data.bills[0].amount, 6932);
  assert.equal(late.data.payments.length, 1);
  const november = applyElectricityBalance(late.data, balance, new Date("2026-11-15T02:00:00Z"), instant);
  assert.equal(november.updatedBill, true); // Identical text in a new month is a new observation.
  const previousMonth = applyElectricityBalance(base(), balance, new Date("2026-09-17T02:00:00Z"), instant);
  assert.equal(previousMonth.updatedBill, false);
  const alreadyPaid = { ...base(), payments: paid.payments };
  assert.equal(applyElectricityBalance(alreadyPaid, balance, receivedAt, instant).updatedBill, false);
});

test("explicit account mapping rejects missing, ambiguous, paused and incompatible bills", () => {
  for (const bills of [[], [bill, { ...bill, id: "other" }], [{ ...bill, paused: true }],
    [{ ...bill, currency: "USD" }], [{ ...bill, frequency: "yearly" as const }]]) {
    const data = { ...base(), bills };
    const result = applyElectricityBalance(data, balance, receivedAt, instant);
    assert.ok(result.error);
    assert.equal(result.data, data);
  }
});

test("normalization retains valid metadata and editor saves preserve updates received while editing", () => {
  const updated = applyElectricityBalance(base(), balance, receivedAt, instant).data;
  const roundtrip = normalizeSubscriptionsData(JSON.parse(JSON.stringify(updated)));
  assert.deepEqual(roundtrip.bills[0].electricityReading, updated.bills[0].electricityReading);
  const edited = applyBillEdit(bill, { ...bill, notes: "new note" }, updated.bills[0]);
  assert.equal(edited.amount, 6932);
  assert.equal(edited.notes, "new note");
  assert.deepEqual(edited.electricityReading, updated.bills[0].electricityReading);
  assert.equal(applyBillEdit(bill, { ...bill, amount: 9000 }, updated.bills[0]).amount, 9000);
  const detached = applyBillEdit(bill, { ...bill, electricityAccountCode: undefined }, updated.bills[0]);
  assert.equal(detached.electricityReading, undefined);
  const malformed = normalizeSubscriptionsData({ ...base(), bills: [{ ...bill, electricityAccountCode: 123, electricityReading: {} }] });
  assert.equal(malformed.bills[0].electricityReading, undefined);
});
