import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";

export type HourlyCredit = {
  balance: string;
  threshold: string;
  rate: string;
  observedAt: string;
};

/** Refills are purchases. Several can share the same estimated due date. */
export function hourlyOccurrenceId(billId: string, expenseId: string) {
  return JSON.stringify([billId, "hourly", expenseId]);
}

const decimal = /^-?(?:\d{1,12}(?:\.\d{1,12})?|\.\d{1,12})$/;
const hourMs = 3_600_000n;

function units(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(12, "0"));
}

export function hourlyRefill(credit: HourlyCredit) {
  if (![credit.balance, credit.threshold, credit.rate].every(value => typeof value === "string" && decimal.test(value))) return null;
  if (typeof credit.observedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(credit.observedAt)) return null;
  const observed = Date.parse(credit.observedAt);
  if (!Number.isFinite(observed) || new Date(observed).toISOString() !== credit.observedAt) return null;
  const threshold = units(credit.threshold);
  const rate = units(credit.rate);
  if (threshold < 0n || rate <= 0n) return null;
  const remaining = units(credit.balance) - threshold;
  // Refill on the first hourly deduction that leaves strictly less than the threshold.
  const hours = remaining < 0n ? 0n : remaining / rate + 1n;
  const due = BigInt(observed) + hours * hourMs;
  if (due < BigInt(Date.UTC(1900, 0, 1)) || due >= BigInt(Date.UTC(9999, 0, 1))) return null;
  const instant = new Date(Number(due));
  return { nextDue: calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant), dueAt: instant.toISOString() };
}

const clock = new Intl.DateTimeFormat("mn-MN", {
  timeZone: DEFAULT_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatRefillTime(dueAt: string) {
  const instant = new Date(dueAt);
  return `${calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant)} ${clock.format(instant)}`;
}
