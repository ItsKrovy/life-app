import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildMobileSnapshot,
  buildSpendView,
  buildRealtimePayload,
} from "../../spend/lib/mobile-snapshot";
import { createDefaultAppData } from "../../spend/types";
import { recordPayment } from "./calc";
import { createDefaultSubscriptionsData, normalizeSubscriptionsData, type Bill } from "./types";
const bill: Bill = {
  id: "power",
  name: "Electricity",
  amount: 150000,
  nextDue: "2026-09-20",
  anchorDay: 20,
  frequency: "monthly",
  category: "Utilities",
  essential: true,
  paused: false,
  autopay: false,
  notes: "private account reference",
};
test("mobile carries discounted charges and cached reminder prices, then restores full price after payment", () => {
  const discounted = { ...bill, discount: { percent: 30, startsOn: "2026-09-20", endsOn: "2026-10-20" } };
  const subscriptions = { ...createDefaultSubscriptionsData(), bills: [discounted] };
  const input = { spend: createDefaultAppData(), now: new Date(2026, 8, 19, 8), subscriptions };
  const snapshot = buildMobileSnapshot(input);
  assert.equal(snapshot.bills?.items[0].amount, 105000);
  assert.equal(snapshot.bills?.items[0].baseAmount, 150000);
  assert.equal(snapshot.bills?.items[0].discountedAmount, 105000);
  assert.deepEqual(snapshot.bills?.items[0].discount, discounted.discount);
  assert.equal(snapshot.spend.billAdvice?.dueSoonTotal, 105000);
  const paid = recordPayment(subscriptions, bill.id, 105000, "2026-09-20", bill.nextDue);
  assert.equal(buildMobileSnapshot({ ...input, subscriptions: paid }).bills?.items[0].amount, 150000);
  assert.equal("bills" in buildRealtimePayload(snapshot), false);
});
test("mobile sends active schedules, while realtime carries bounded advice without private notes", () => {
  const snapshot = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions: {
      ...createDefaultSubscriptionsData(),
      bills: [bill, { ...bill, id: "paused", paused: true }],
    },
  });
  assert.equal(snapshot.bills?.items.length, 1);
  assert.equal(snapshot.spend.billAdvice?.dueSoonTotal, 150000);
  assert.equal(snapshot.spend.billAdvice?.shortfall, null);
  assert.equal(snapshot.spend.billAdvice?.markedCount, 1);
  const realtime = buildRealtimePayload(snapshot);
  assert.deepEqual(realtime.spend.billAdvice, snapshot.spend.billAdvice);
  assert.equal("bills" in realtime, false);
  assert.equal(
    JSON.stringify(snapshot).includes("private account reference"),
    false,
  );
});
test("hourly refill forecasts are separate from recurring reminders and omit credit inputs", () => {
  const snapshot = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions: normalizeSubscriptionsData({ bills: [{ ...bill, frequency: "hourly", amount: 17.95,
      currency: "USD", hourlyCredit: { balance: "2.45", threshold: "1", rate: "0.5",
        observedAt: "2026-09-19T14:30:00.000Z" } }] }),
  });
  assert.deepEqual(snapshot.bills?.items, []);
  assert.deepEqual(snapshot.bills?.hourlyForecasts, [{ id: "power", name: "Electricity", amount: 17.95,
    currency: "USD", nextDue: "2026-09-20", estimatedAt: "2026-09-19T17:30:00.000Z" }]);
  assert.equal(snapshot.spend.billAdvice?.next?.estimatedAt, "2026-09-19T17:30:00.000Z");
  assert.equal(JSON.stringify(snapshot).includes("hourlyCredit"), false);
});

test("omitted bills remain compatible with older callers; empty bills explicitly clear schedules", () => {
  const spend = createDefaultAppData();
  assert.equal(buildMobileSnapshot({ spend }).bills, undefined);
  const empty = buildMobileSnapshot({
    spend,
    subscriptions: createDefaultSubscriptionsData(),
  });
  assert.deepEqual(empty.bills?.items, []);
  assert.equal(empty.spend.billAdvice?.next, null);
});

test("mobile keeps MNT contract and carries original FX metadata", () => {
  const conversion = {
    originalAmount: 7.99,
    originalCurrency: "USD",
    convertedAmount: 28740.03,
    convertedCurrency: "MNT" as const,
    exchangeRate: "3597",
    exchangeRateDate: "2026-09-19",
    exchangeRateProvider: "golomt" as const,
    exchangeRateType: "non_cash_sell" as const,
  };
  const subscriptions = {
    ...createDefaultSubscriptionsData(),
    bills: [{ ...bill, amount: 7.99, currency: "USD", conversion }],
  };
  const snapshot = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions,
  });
  assert.equal(snapshot.bills?.items[0].amount, 28740.03);
  assert.equal(snapshot.bills?.items[0].originalAmount, 7.99);
  assert.equal(snapshot.spend.billAdvice?.dueSoonTotal, 28740.03);
  const unavailable = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions: {
      ...subscriptions,
      bills: [{ ...subscriptions.bills[0], conversion: undefined }],
    },
  });
  assert.deepEqual(unavailable.bills?.items, []);
  assert.deepEqual(unavailable.bills?.unavailableBillIds, [bill.id]);
  assert.equal(unavailable.spend.billAdvice?.markedCount, 1);
  assert.equal(unavailable.spend.billAdvice?.spendableAfterBills, null);
});

test("mobile carries optional occurrence marker and server-computed marked advice", () => {
  const marked = { ...bill, coverFromLeftoverDue: bill.nextDue };
  const snapshot = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions: { ...createDefaultSubscriptionsData(), bills: [marked] },
  });
  assert.equal(snapshot.bills?.items[0].coverFromLeftoverDue, bill.nextDue);
  assert.equal(snapshot.spend.billAdvice?.markedCount, 1);
  assert.equal(snapshot.spend.billAdvice?.marked[0].id, bill.id);
  const dated = {
    ...marked,
    serviceWindow: { kind: "previous-calendar" as const },
  };
  const withPeriod = buildMobileSnapshot({
    spend: createDefaultAppData(),
    now: new Date(2026, 8, 19, 8),
    subscriptions: { ...createDefaultSubscriptionsData(), bills: [dated] },
  });
  assert.equal(withPeriod.bills?.items[0].periodStart, "2026-08-01");
  assert.equal(withPeriod.bills?.items[0].periodEnd, "2026-08-31");
  assert.equal(withPeriod.spend.billAdvice?.marked[0].periodStart, "2026-08-01");
  assert.equal(withPeriod.spend.billAdvice?.next?.periodEnd, "2026-08-31");
});


test("mobile and web share arrears, payment reconciliation, and cycle-limited funding", () => {
  const now = new Date(2026, 8, 19, 8);
  const spend = { ...createDefaultAppData(),
    revenue: { payday: 22, entries: [{ id: "income", amount: 500000, receivedOn: "2026-09-19", createdAt: now.toISOString() }],
      endDate: "2026-09-21", spendFrom: "2026-09-19", setupMode: "balance" as const, saveThisMonth: false },
    budget: { dailyLimit: 10000, updatedAt: now.toISOString() },
  };
  const subscriptions = { ...createDefaultSubscriptionsData(), bills: [{ ...bill, amount: 40000, nextDue: "2026-09-29" }] };
  const snapshot = buildMobileSnapshot({ spend, subscriptions, now });
  const web = buildSpendView(spend, now, subscriptions);
  assert.deepEqual(snapshot.spend.billAdvice, web.billAdvice);
  assert.equal(web.billAdvice?.reservedFund.required, 0);
  assert.equal(web.billAdvice?.reservedFund.status, "active");
  assert.equal(web.billAdvice?.fundingEnd, "2026-09-21");
  assert.equal(web.billAdvice?.fundingDays, 2);
  assert.equal(web.billAdvice?.markedCount, 0);
  assert.equal(web.billAdvice?.dueSoonCount, 0);
  assert.equal(web.billAdvice?.shortfall, 0);
  const arrears = { ...subscriptions, bills: [{ ...bill, nextDue: "2026-07-20" }] };
  const before = buildMobileSnapshot({ spend, subscriptions: arrears, now });
  assert.equal(before.spend.billAdvice?.markedCount, 0);
  assert.equal(before.spend.billAdvice?.reservedFund.required, before.spend.billAdvice?.dueSoonTotal);
  const paid = recordPayment(arrears, bill.id, bill.amount, "2026-09-19", "2026-07-20");
  const after = buildMobileSnapshot({ spend, subscriptions: { ...paid, bills: arrears.bills }, now });
  assert.equal(after.spend.billAdvice?.markedCount, 0);
  assert.equal(after.spend.billAdvice?.reservedFund.required, 300000);
  assert.equal(after.bills?.items[0].nextDue, "2026-08-20");
  assert.equal(after.spend.billAdvice?.next?.nextDue, "2026-08-20");
});
