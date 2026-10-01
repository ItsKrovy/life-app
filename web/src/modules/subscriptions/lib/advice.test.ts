import assert from "node:assert/strict";
import { test } from "node:test";
import { billFundingWindow, spendBuffer } from "../../spend/lib/stats";
import { recordPayment, undoPayment } from "./calc";
import { billAdvice, isBillAutoCovered, isBillCovered } from "./advice";
import { createDefaultSubscriptionsData, type Bill } from "./types";

const bill: Bill = {
  id: "power", name: "Electricity", amount: 150000,
  nextDue: "2026-09-20", anchorDay: 20, frequency: "monthly",
  category: "Utilities", paused: false, autopay: false, essential: true, notes: "",
};
const doc = (...bills: Bill[]) => ({ ...createDefaultSubscriptionsData(), bills });
const marked = (value: Bill): Bill => ({ ...value, coverFromLeftoverDue: value.nextDue });

test("a service period explains the commitment without changing the hold", () => {
  const withPeriod = { ...bill, serviceWindow: { kind: "previous-calendar" as const } };
  const advice = billAdvice(doc(withPeriod), 200000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  const plain = billAdvice(doc(bill), 200000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(advice.marked[0].periodStart, "2026-08-01");
  assert.equal(advice.marked[0].periodEnd, "2026-08-31");
  assert.equal(advice.next?.periodStart, "2026-08-01");
  assert.equal(advice.spendableAfterBills, plain.spendableAfterBills);
  assert.equal(advice.shortfall, plain.shortfall);
  assert.equal(plain.marked[0].periodStart, undefined);
});

test("bills due within ten days are automatically covered from leftover", () => {
  const advice = billAdvice(doc(bill), 200000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(advice.dueSoonCount, 1);
  assert.equal(advice.markedCount, 1);
  assert.equal(advice.spendableAfterBills, 50000);
});

test("future bills warn at ten days, but remain unheld before the window", () => {
  const future = { ...bill, nextDue: "2026-09-29", amount: 150000 };
  const early = billAdvice(doc(future), 100000, "2026-09-18", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(early.markedCount, 0);
  assert.equal(early.spendableAfterBills, 100000);
  const window = billAdvice(doc(future), 100000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(window.markedCount, 1);
  assert.equal(window.shortfall, 50000);
  assert.equal(window.marked[0].achievableByDue, true);
});

test("marked bills support full, exact, and recoverable shortfall coverage", () => {
  assert.equal(billAdvice(doc(marked(bill)), 200000, "2026-09-19").spendableAfterBills, 50000);
  assert.equal(billAdvice(doc(marked(bill)), 150000, "2026-09-19").spendableAfterBills, 0);
  const short = billAdvice(doc(marked({ ...bill, nextDue: "2026-09-29", coverFromLeftoverDue: "2026-09-29" })), 110000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(short.shortfall, 40000);
  assert.equal(short.zeroSpendDays, 4);
  assert.equal(short.marked[0].achievableByDue, true);
  assert.equal(short.dueSoonCount, 1);
});

test("combined allocation is due-date then id order and overdue marks remain held", () => {
  const later = marked({ ...bill, id: "z", amount: 100000, nextDue: "2026-09-25" });
  const earlier = marked({ ...bill, id: "a", amount: 100000, nextDue: "2026-09-18" });
  const advice = billAdvice(doc(later, earlier), 150000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.deepEqual(advice.marked.map((item) => item.id), ["a", "z"]);
  assert.deepEqual(advice.marked.map((item) => item.allocated), [100000, 50000]);
  assert.equal(advice.markedTotal, 200000);
  assert.equal(advice.overdueCount, 1);
});

test("paused, stale markers, unknown balances, currency and FX never claim coverage", () => {
  const stale = { ...bill, nextDue: "2026-10-20", coverFromLeftoverDue: "2026-08-20" };
  assert.equal(billAdvice(doc(stale), 200000, "2026-09-19").markedCount, 0);
  assert.equal(billAdvice(doc(marked({ ...bill, paused: true })), 200000, "2026-09-19").markedCount, 0);
  assert.equal(billAdvice(doc(marked(bill)), null, "2026-09-19").shortfall, null);
  assert.equal(billAdvice(doc(marked(bill)), 200000, "2026-09-19", "USD").spendableAfterBills, null);
  const foreign = marked({ ...bill, currency: "USD", conversion: undefined });
  assert.equal(billAdvice(doc(foreign), 200000, "2026-09-19").marked[0].coverage, "unknown");
});

test("missing daily plan never invents recovery days and impossible pace is urgent", () => {
  assert.equal(billAdvice(doc(marked(bill)), 100000, "2026-09-19", "MNT", 0).zeroSpendDays, null);
  const urgent = billAdvice(doc(marked(bill)), 100000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.equal(urgent.zeroSpendDays, 5);
  assert.equal(urgent.marked[0].achievableByDue, false);
});

test("bills share future saving capacity, including bills due on the same day", () => {
  const first = { ...bill, id: "a", amount: 60000, nextDue: "2026-09-25" };
  const second = { ...first, id: "b" };
  const advice = billAdvice(doc(second, first), 20000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.deepEqual(advice.marked.map((item) => item.shortfall), [40000, 60000]);
  assert.deepEqual(advice.marked.map((item) => item.zeroSpendDays), [4, 10]);
  assert.deepEqual(advice.marked.map((item) => item.achievableByDue), [true, false]);
  assert.equal(advice.zeroSpendDays, 10);
});

test("later deadlines can accommodate cumulative recovery without double counting cash", () => {
  const first = { ...bill, id: "a", amount: 60000, nextDue: "2026-09-23" };
  const second = { ...first, id: "b", nextDue: "2026-09-29" };
  const advice = billAdvice(doc(first, second), 20000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.deepEqual(advice.marked.map((item) => item.zeroSpendDays), [4, 10]);
  assert.ok(advice.marked.every((item) => item.achievableByDue));
});

test("unknown FX does not turn cumulative recovery into a zero-day promise", () => {
  const foreign = { ...bill, id: "foreign", currency: "USD" };
  const advice = billAdvice(doc(bill, foreign), 200000, "2026-09-19", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.ok(advice.marked.every((item) => item.zeroSpendDays === null));
  assert.ok(advice.marked.every((item) => item.achievableByDue === null));
});


test("arrears totals and reservations share occurrence identities and payment reconciliation", () => {
  const overdue = { ...bill, nextDue: "2024-01-31", anchorDay: 31, amount: 100 };
  const data = doc(overdue);
  const before = billAdvice(data, 1000, "2024-03-25");
  assert.equal(before.dueSoonTotal, 300);
  assert.equal(before.markedTotal, before.dueSoonTotal);
  assert.equal(before.overdueCount, 2);
  assert.deepEqual(before.marked.map((b) => b.nextDue), ["2024-01-31", "2024-02-29", "2024-03-31"]);
  assert.equal(new Set(before.marked.map((b) => b.occurrenceId)).size, 3);
  const paid = recordPayment(data, bill.id, 100, "2024-03-25", overdue.nextDue);
  assert.equal(paid.payments[0].occurrenceId, before.marked[0].occurrenceId);
  const after = billAdvice(paid, 1000, "2024-03-25");
  assert.equal(after.markedTotal, 200);
  assert.deepEqual(after.marked.map((b) => b.occurrenceId), before.marked.slice(1).map((b) => b.occurrenceId));
  assert.equal(billAdvice(undoPayment(paid, paid.payments[0].id), 1000, "2024-03-25").markedTotal, 300);
  // A retained payment wins over a stale schedule cursor; never reserve it twice.
  const stale = { ...paid, bills: data.bills };
  assert.equal(billAdvice(stale, 1000, "2024-03-25").markedTotal, 200);
  assert.equal(recordPayment(stale, bill.id, 100, "2024-03-25", overdue.nextDue), stale);
});

test("annual leap day returns without drift and custom periods follow each occurrence", () => {
  const annual = { ...bill, nextDue: "2024-02-29", anchorDay: 29, frequency: "yearly" as const };
  const result = billAdvice(doc(annual), 1000000, "2028-02-20");
  assert.deepEqual(result.marked.map((b) => b.nextDue), ["2024-02-29", "2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
  const custom = { ...bill, nextDue: "2024-01-31", anchorDay: 31,
    serviceWindow: { kind: "custom" as const, start: "2024-01-01", end: "2024-01-31", startDay: 1, endDay: 31 } };
  assert.deepEqual(billAdvice(doc(custom), 0, "2024-03-25").marked.map((b) => b.periodEnd), ["2024-01-31", "2024-02-29", "2024-03-31"]);
});

test("manual marks deduplicate, paused schedules retain arrears on resume, missing FX totals are unknown", () => {
  assert.equal(billAdvice(doc(marked(bill)), 0, "2026-09-19").markedCount, 1);
  const paused = { ...bill, paused: true, nextDue: "2026-07-20" };
  assert.equal(billAdvice(doc(paused), 0, "2026-09-19").dueSoonCount, 0);
  assert.equal(billAdvice(doc({ ...paused, paused: false }), 0, "2026-09-19").markedCount, 3);
  assert.equal(billAdvice(doc({ ...bill, currency: "USD" }), 0, "2026-09-19").dueSoonTotal, null);
});

test("recovery stops at the recorded funding end and never exceeds remaining cash", () => {
  const future = { ...bill, nextDue: "2026-09-29", amount: 50000 };
  const check = (endDate: string, remaining = 100000, recoveryDeficit = 0) =>
    billAdvice(doc(future), 0, "2026-09-19", "MNT", 10000, { endDate, remaining, recoveryDeficit });
  assert.equal(check("2026-09-23").marked[0].achievableByDue, false);
  assert.equal(check("2026-09-24").marked[0].achievableByDue, true);
  assert.equal(check("2026-09-30", 40000).marked[0].achievableByDue, false);
  assert.equal(check("2026-09-24", 100000, 10000).marked[0].achievableByDue, false);
  assert.equal(check("2026-09-24", 100000, 10000).zeroSpendDays, 6);
  assert.equal(check("2026-09-19").fundingDays, 0);
  assert.equal(check("2026-09-18").marked[0].achievableByDue, false);
  assert.equal(billAdvice(doc(future), 0, "2026-09-19", "MNT", 10000).marked[0].achievableByDue, null);
  assert.equal(billAdvice(doc(bill), 0, "2026-09-21").marked[0].achievableByDue, false);
});


test("funding context carries recovery debt into today and reduces it in Foresee", () => {
  const now = new Date(2026, 8, 19);
  const buffer = spendBuffer(50000, 10000, 2, 100000);
  const cycle = { status: "active", endDate: new Date(2026, 8, 24), remaining: 100000 };
  assert.equal(billFundingWindow(cycle, buffer, now)?.recoveryDeficit, 30000);
  assert.equal(billFundingWindow(cycle, buffer, now, new Date(2026, 8, 21))?.recoveryDeficit, 10000);
  assert.equal(billFundingWindow({ ...cycle, status: "expired" }, buffer, now), null);
  assert.equal(billFundingWindow({ ...cycle, endDate: null }, buffer, now), null);
});

test("reserved fund uses the recorded inclusive cycle, carries arrears, and expands recurring occurrences", () => {
  const monthly = { ...bill, nextDue: "2026-07-31", anchorDay: 31, amount: 100 };
  const advice = billAdvice(
    doc(monthly),
    250,
    "2026-09-10",
    "MNT",
    10,
    { endDate: "2026-09-30", remaining: 1000 },
    { startDate: "2026-09-01", endDate: "2026-09-30" },
  );
  assert.equal(advice.reservedFund.status, "active");
  assert.equal(advice.reservedFund.required, 300);
  assert.equal(advice.reservedFund.funded, 250);
  assert.equal(advice.reservedFund.shortfall, 50);
  assert.equal(advice.reservedFund.occurrenceCount, 3);
  assert.equal(advice.markedCount, 0);
  assert.equal(advice.markedTotal, 0);
  assert.equal(advice.spendableAfterBills, 250);
});

test("cycle and ten-day/manual commitments deduplicate by occurrence identity", () => {
  const inCycle = marked({ ...bill, amount: 100, nextDue: "2026-09-20" });
  const nextCycle = marked({ ...bill, id: "later", amount: 40, nextDue: "2026-10-15" });
  const advice = billAdvice(
    doc(inCycle, nextCycle),
    200,
    "2026-09-19",
    "MNT",
    null,
    null,
    { startDate: "2026-09-01", endDate: "2026-09-30" },
  );
  assert.equal(advice.reservedFund.required, 100);
  assert.equal(advice.reservedFund.additionalCommitments, 0);
  assert.equal(advice.markedTotal, 0);
  assert.equal(advice.markedCount, 0);
  assert.equal(advice.spendableAfterBills, 200);
});

test("missing cycles and FX are explicit, while paused and paid occurrences leave the fund", () => {
  const foreign = { ...bill, currency: "USD", conversion: undefined };
  assert.equal(billAdvice(doc(bill), 1000, "2026-09-19").reservedFund.status, "no_cycle");
  const incomplete = billAdvice(doc(foreign), 1000, "2026-09-19", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(incomplete.reservedFund.status, "incomplete");
  assert.equal(incomplete.reservedFund.required, null);
  const paused = billAdvice(doc({ ...bill, paused: true }), 1000, "2026-09-19", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(paused.reservedFund.required, 0);
  const deleted = billAdvice(doc(), 1000, "2026-09-19", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(deleted.reservedFund.required, 0);
  const paid = recordPayment(doc(bill), bill.id, bill.amount, "2026-09-19", bill.nextDue);
  const after = billAdvice(paid, 1000, "2026-09-19", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(after.reservedFund.required, 0);
});

test("cycle rollover starts holding the next cycle’s essential bill", () => {
  const next = { ...bill, amount: 125, nextDue: "2026-10-02" };
  const current = billAdvice(doc(next), 500, "2026-09-25", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(current.reservedFund.required, 0);
  assert.equal(current.reservedFund.additionalCommitments, 0);
  assert.equal(current.markedTotal, 0);
  assert.equal(current.markedCount, 0);
  const rolled = billAdvice(doc(next), 500, "2026-10-01", "MNT", null, null, {
    startDate: "2026-10-01", endDate: "2026-10-31",
  });
  assert.equal(rolled.reservedFund.required, 125);
  assert.equal(rolled.reservedFund.additionalCommitments, 0);
  assert.equal(rolled.markedTotal, 0);
  assert.equal(rolled.markedCount, 0);
  assert.equal(rolled.spendableAfterBills, 500);
});

test("a paid occurrence releases its hold while the recorded spend reduces cash once", () => {
  const cycle = { startDate: "2026-09-01", endDate: "2026-09-30" };
  const before = billAdvice(doc(bill), 200000, "2026-09-19", "MNT", null, null, cycle);
  assert.equal(before.reservedFund.required, 150000);
  assert.equal(before.spendableAfterBills, 200000);
  const paid = recordPayment(doc(bill), bill.id, bill.amount, "2026-09-19", bill.nextDue);
  const after = billAdvice(paid, 50000, "2026-09-19", "MNT", null, null, cycle);
  assert.equal(after.reservedFund.required, 0);
  assert.equal(after.reservedFund.drawn, bill.amount);
  assert.equal(after.spendableAfterBills, 50000);
});

test("a priced essential stays in the fund while a non-essential is the commitment", () => {
  const cycle = { startDate: "2026-09-01", endDate: "2026-09-30" };
  const netflix = {
    ...bill, id: "netflix", name: "Netflix", essential: false,
    category: "Entertainment" as const, amount: 20000,
  };
  const mixed = billAdvice(doc(bill, netflix), 200000, "2026-09-19", "MNT", null, null, cycle);
  assert.equal(mixed.reservedFund.required, 150000);
  assert.equal(mixed.marked.some((item) => item.id === "power"), false);
  assert.equal(mixed.marked.some((item) => item.id === "netflix"), true);
  assert.equal(mixed.markedTotal, 20000);
  assert.equal(mixed.reservedFund.additionalCommitments, 20000);
  assert.equal(mixed.spendableAfterBills, 180000);
  const later = billAdvice(doc({ ...netflix, nextDue: "2026-10-20" }), 200000, "2026-09-19", "MNT", null, null, cycle);
  assert.equal(later.markedCount, 0);
});

test("an unpriced essential stays in commitments until the fund can hold it", () => {
  const foreign = { ...bill, currency: "USD" as const, conversion: undefined, nextDue: "2026-09-20" };
  const incomplete = billAdvice(doc(foreign), 1000, "2026-09-01", "MNT", null, null, {
    startDate: "2026-09-01", endDate: "2026-09-30",
  });
  assert.equal(incomplete.reservedFund.status, "incomplete");
  assert.equal(incomplete.reservedFund.required, null);
  assert.equal(incomplete.markedCount, 1);
  assert.equal(incomplete.spendableAfterBills, null);
});

test("a bill on the 25th is excluded from a cycle ending on the 22nd", () => {
  const cycle = { startDate: "2026-08-23", endDate: "2026-09-22" };
  for (const essential of [true, false]) {
    for (const manual of [true, false]) {
      const next = { ...bill, essential, nextDue: "2026-09-25", currency: "USD" as const,
        ...(manual ? { coverFromLeftoverDue: "2026-09-25" } : {}) };
      const advice = billAdvice(doc(next), 200000, "2026-09-19", "MNT", 10000, null, cycle);
      assert.equal(advice.markedCount, 0);
      assert.equal(advice.dueSoonCount, 0);
      assert.equal(advice.next, null);
      assert.equal(advice.reservedFund.required, 0);
      assert.equal(advice.spendableAfterBills, 200000);
      assert.equal(advice.shortfall, 0);
      assert.equal(isBillAutoCovered(next, "2026-09-19", cycle), false);
      assert.equal(isBillCovered(next, "2026-09-19", cycle), false);
    }
  }
  const onEnd = { ...bill, essential: false, nextDue: cycle.endDate };
  assert.equal(billAdvice(doc(onEnd), 200000, "2026-09-19", "MNT", null, null, cycle).markedCount, 1);
  assert.equal(isBillCovered(onEnd, "2026-09-19", cycle), true);
});
