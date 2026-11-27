import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPeriod, servicePeriod, shiftMonth } from "./period";
import type { Bill } from "./types";

const bill: Bill = {
  id: "power",
  name: "Electricity",
  amount: 50000,
  category: "Utilities",
  frequency: "monthly",
  nextDue: "2026-10-10",
  anchorDay: 10,
  paused: false,
  autopay: false,
  notes: "",
};

test("presets derive the service period from the due date", () => {
  assert.deepEqual(servicePeriod({ ...bill, serviceWindow: { kind: "prepaid" } }), {
    start: "2026-10-10",
    end: "2026-11-09",
  });
  assert.deepEqual(servicePeriod({ ...bill, serviceWindow: { kind: "postpaid" } }), {
    start: "2026-09-10",
    end: "2026-10-09",
  });
  assert.deepEqual(servicePeriod({ ...bill, serviceWindow: { kind: "calendar" } }), {
    start: "2026-10-01",
    end: "2026-10-31",
  });
  assert.deepEqual(servicePeriod({ ...bill, serviceWindow: { kind: "previous-calendar" } }), {
    start: "2026-09-01",
    end: "2026-09-30",
  });
  assert.equal(servicePeriod(bill), null);
});

test("calendar periods cross year boundaries and follow yearly bills", () => {
  const january = { ...bill, nextDue: "2026-01-05", anchorDay: 5 };
  assert.deepEqual(servicePeriod({ ...january, serviceWindow: { kind: "previous-calendar" } }), {
    start: "2025-12-01",
    end: "2025-12-31",
  });
  const annual = { ...bill, frequency: "yearly" as const, nextDue: "2026-03-15", anchorDay: 15 };
  assert.deepEqual(servicePeriod({ ...annual, serviceWindow: { kind: "calendar" } }), {
    start: "2026-01-01",
    end: "2026-12-31",
  });
  assert.deepEqual(servicePeriod({ ...annual, serviceWindow: { kind: "previous-calendar" } }), {
    start: "2025-01-01",
    end: "2025-12-31",
  });
});

test("prepaid and postpaid clamp leap-day anniversaries", () => {
  const leap = {
    ...bill,
    frequency: "yearly" as const,
    nextDue: "2024-02-29",
    anchorDay: 29,
    serviceWindow: { kind: "prepaid" as const },
  };
  assert.deepEqual(servicePeriod(leap), { start: "2024-02-29", end: "2025-02-27" });
  assert.deepEqual(servicePeriod({ ...leap, serviceWindow: { kind: "postpaid" } }), {
    start: "2023-02-28",
    end: "2024-02-28",
  });
  assert.equal(shiftMonth("2024-01-31", 1, 31), "2024-02-29");
  assert.equal(shiftMonth("2024-02-29", 1, 31), "2024-03-31");
});

test("period copy keeps one year when the window stays inside it", () => {
  assert.equal(formatPeriod("2026-09-01", "2026-09-30"), "2026 оны 9-р сарын 1 – 9-р сарын 30");
  assert.equal(formatPeriod("2025-12-15", "2026-01-14"), "2025 оны 12-р сарын 15 – 2026 оны 1-р сарын 14");
});
