import assert from "node:assert/strict";
import { test } from "node:test";
import { billAmount, monthlyCost, recordPayment, undoPayment, unpaidOccurrences } from "./calc";
import { billConversion, billOriginalAmount, discountEndDate } from "./discount";
import { billAdvice } from "./advice";
import { applyBillEdit } from "./edit";
import { matchBillCharge } from "./reserve";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type Bill } from "./types";

const bill: Bill = {
  id: "internet", name: "Internet", amount: 50000, currency: "MNT",
  category: "Internet & phone", frequency: "monthly", nextDue: "2026-11-09", anchorDay: 9,
  paused: false, autopay: false, essential: true, notes: "",
  discount: { percent: 30, startsOn: "2026-11-09", endsOn: "2026-12-09" },
};
const doc = () => ({ ...createDefaultSubscriptionsData(), bills: [bill] });

test("a one-month sale prices only eligible due dates and retains the base price", () => {
  assert.equal(billAmount({ ...bill, nextDue: "2026-11-08" }), 50000);
  assert.equal(billAmount(bill), 35000);
  assert.equal(billAmount({ ...bill, nextDue: "2026-12-08" }), 35000);
  assert.equal(billAmount({ ...bill, nextDue: "2026-12-09" }), 50000);
  assert.equal(bill.amount, 50000);
  assert.equal(monthlyCost([bill]), 35000);
  assert.equal(monthlyCost([{ ...bill, frequency: "yearly", amount: 120000 }]), 7000);
  assert.equal(billAmount({ ...bill, discount: { ...bill.discount!, percent: 100 } }), 0);
});

test("month durations clamp month ends, including leap years and year boundaries", () => {
  assert.equal(discountEndDate("2024-01-31", 1), "2024-02-29");
  assert.equal(discountEndDate("2025-01-31", 1), "2025-02-28");
  assert.equal(discountEndDate("2026-11-09", 2), "2027-01-09");
  assert.equal(discountEndDate("2024-02-29", 12), "2025-02-28");
  for (const [start, months] of [["invalid", 1], ["2026-11-09", 0], ["2026-11-09", 1.5], ["9999-12-31", 1]] as const) {
    assert.equal(discountEndDate(start, months), "");
  }
});

test("arrears retain their sale price after expiry, future reserves and SMS matches use full price", () => {
  assert.deepEqual(unpaidOccurrences(doc(), "2026-12-09").map(billAmount), [35000, 50000]);
  const advice = billAdvice(doc(), 100000, "2026-12-09", "MNT", 10000, null,
    { startDate: "2026-12-01", endDate: "2026-12-31" });
  assert.equal(advice.reservedFund.required, 85000);
  assert.equal(matchBillCharge(doc(), "CARD PURCHASE", 35000, "2026-11-09")?.billId, bill.id);
  const paid = recordPayment(doc(), bill.id, 34999, "2026-11-09", bill.nextDue);
  assert.equal(paid.payments[0].amount, 34999);
  assert.equal(paid.bills[0].amount, 50000);
  assert.equal(billAmount(paid.bills[0]), 50000);
  assert.equal(matchBillCharge(paid, "CARD PURCHASE", 50000, "2026-12-09")?.billId, bill.id);
  assert.equal(billAmount(undoPayment(paid, paid.payments[0].id).bills[0]), 35000);
});

test("foreign discounts round in source currency before FX and can freeze the discounted receipt", () => {
  const foreign: Bill = { ...bill, amount: 7.99, currency: "USD", conversion: {
    originalAmount: 7.99, originalCurrency: "USD", convertedAmount: 28740.03,
    convertedCurrency: "MNT", exchangeRate: "3597", exchangeRateDate: "2026-11-09",
    exchangeRateProvider: "golomt", exchangeRateType: "non_cash_sell",
  } };
  assert.equal(billOriginalAmount(foreign), 5.59);
  assert.equal(billAmount(foreign), 20107.23);
  const paid = recordPayment({ ...doc(), bills: [foreign] }, bill.id, 20107.23, bill.nextDue, bill.nextDue, foreign.conversion);
  assert.equal(paid.payments[0].conversion?.originalAmount, 5.59);
  assert.equal(paid.payments[0].conversion?.convertedAmount, 20107.23);
  assert.deepEqual(paid.payments[0].conversion, billConversion(foreign));
  assert.equal(billAmount(paid.bills[0]), 28740.03);
  assert.ok(Number.isNaN(billAmount({ ...foreign, conversion: undefined })));
});

test("normalization retains valid discounts, discards malformed discounts, and supports older bills", () => {
  assert.deepEqual(normalizeSubscriptionsData(doc()).bills[0].discount, bill.discount);
  for (const discount of [undefined, null, {}, { ...bill.discount, percent: -1 },
    { ...bill.discount, percent: 101 }, { ...bill.discount, percent: NaN },
    { ...bill.discount, percent: "30" }, { ...bill.discount, startsOn: "2026-02-30" },
    { ...bill.discount, endsOn: bill.discount!.startsOn }]) {
    const normalized = normalizeSubscriptionsData({ bills: [{ ...bill, discount }] }).bills[0];
    assert.equal(normalized.discount, undefined);
    assert.equal(billAmount(normalized), 50000);
  }
});

test("discount edits preserve a payment that arrives while the editor is open", () => {
  const edited = { ...bill, discount: { ...bill.discount!, percent: 50 } };
  const paid = recordPayment(doc(), bill.id, 35000, bill.nextDue, bill.nextDue);
  const merged = applyBillEdit(bill, edited, paid.bills[0]);
  assert.equal(merged.nextDue, "2026-12-09");
  assert.equal(merged.discount?.percent, 50);
  assert.equal(billAmount(merged), 50000);
  assert.equal(billAmount(applyBillEdit(bill, { ...bill, discount: undefined }, bill)), 50000);
});
