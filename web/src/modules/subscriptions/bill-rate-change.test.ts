import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BillRateChange } from "./bill-rate-change";
import type { Bill } from "./lib/types";

const bill: Bill = {
  id: "streaming", name: "Streaming", amount: 10, currency: "USD",
  category: "Entertainment", frequency: "monthly", nextDue: "2026-09-30",
  paused: false, autopay: false, notes: "", anchorDay: 30,
  conversion: {
    originalAmount: 10, originalCurrency: "USD", convertedAmount: 35000,
    convertedCurrency: "MNT", exchangeRate: "3500", exchangeRateDate: "2026-09-29",
    exchangeRateProvider: "golomt", exchangeRateType: "non_cash_sell",
  },
};

test("bill row compares the full bill cost for rising and falling rates", () => {
  for (const direction of ["up", "down"] as const) {
    const markup = renderToStaticMarkup(createElement(BillRateChange, {
      bill, change: { currency: "USD", direction, amount: 10 },
    }));
    assert.match(markup, direction === "up" ? /34,900.00/ : /35,100.00/);
    assert.match(markup, /35,000.00/);
    assert.match(markup, / → /);
    assert.match(markup, direction === "up" ? /text-red-300/ : /text-emerald-300/);
    assert.doesNotMatch(markup, /Before \(yesterday\)|After \(today\)|Good for you|Bad for you/);
  }
});

test("bill row omits comparisons when conversion or daily comparison is unavailable", () => {
  assert.equal(renderToStaticMarkup(createElement(BillRateChange, { bill })), "");
  assert.equal(renderToStaticMarkup(createElement(BillRateChange, {
    bill: { ...bill, conversion: undefined },
    change: { currency: "USD", direction: "up", amount: 10 },
  })), "");
});

test("FX comparisons use the discounted bill on both sides", () => {
  const markup = renderToStaticMarkup(createElement(BillRateChange, {
    bill: { ...bill, discount: { percent: 30, startsOn: "2026-09-01", endsOn: "2026-10-01" } },
    change: { currency: "USD", direction: "up", amount: 10 },
  }));
  assert.match(markup, /24,430.00/);
  assert.match(markup, /24,500.00/);
});
