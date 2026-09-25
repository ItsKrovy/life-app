import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildMobileSnapshot,
  buildRealtimePayload,
} from "../../spend/lib/mobile-snapshot";
import { createDefaultAppData } from "../../spend/types";
import { createDefaultSubscriptionsData, type Bill } from "./types";
const bill: Bill = {
  id: "power",
  name: "Electricity",
  amount: 150000,
  nextDue: "2026-09-20",
  anchorDay: 20,
  frequency: "monthly",
  category: "Utilities",
  paused: false,
  autopay: false,
  notes: "private account reference",
};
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
