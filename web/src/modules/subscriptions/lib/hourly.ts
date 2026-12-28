import type { Bill, Payment } from "./types";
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

/** Project purchases onto the last manual observation, without rewriting it.
 * The provider still charges on the original hourly boundaries. */
export function hourlyProjection(bill: Bill, payments: Payment[]) {
  const credit = bill.hourlyCredit;
  if (bill.frequency !== "hourly" || !credit || !hourlyRefill(credit)) return null;
  const observed = Date.parse(credit.observedAt);
  const day = calendarDateInTimeZone(DEFAULT_TIME_ZONE, new Date(observed));
  let balance = units(credit.balance);
  let latest = observed;
  const counted = new Set<string>();
  for (const payment of payments) {
    const purchase = payment.hourlyExpense;
    if (payment.billId !== bill.id || !purchase || counted.has(purchase.id)) continue;
    const time = Date.parse(purchase.occurredAt);
    if (payment.paidOn < day || (payment.paidOn === day && time <= observed)) continue;
    // Older links lack a service-currency amount. A newer observation resolves them.
    if (!purchase.refill || purchase.refill.currency !== (bill.currency ?? "MNT") ||
        typeof purchase.refill.amount !== "string" || !decimal.test(purchase.refill.amount) ||
        units(purchase.refill.amount) <= 0n || !Number.isFinite(time)) return null;
    counted.add(purchase.id);
    balance += units(purchase.refill.amount);
    latest = Math.max(latest, time);
  }
  if (!counted.size) return credit;
  const hours = BigInt(latest - observed) / hourMs;
  balance -= hours * units(credit.rate);
  const digits = (balance < 0n ? -balance : balance).toString().padStart(13, "0");
  const value = (balance < 0n ? "-" : "") + digits.slice(0, -12) + "." + digits.slice(-12);
  const projected = { ...credit, balance: value.replace(/0+$/, "").replace(/\.$/, ""),
    observedAt: new Date(observed + Number(hours * hourMs)).toISOString() };
  return hourlyRefill(projected) ? projected : null;
}

export function refreshHourlyDue(bill: Bill, payments: Payment[]): Bill {
  if (bill.frequency !== "hourly" || !bill.hourlyCredit) return bill;
  const credit = hourlyProjection(bill, payments) ?? bill.hourlyCredit;
  const nextDue = hourlyRefill(credit)?.nextDue;
  return nextDue && nextDue !== bill.nextDue ? { ...bill, nextDue, anchorDay: Number(nextDue.slice(8)) } : bill;
}

const clock = new Intl.DateTimeFormat("mn-MN", {
  timeZone: DEFAULT_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatRefillTime(dueAt: string) {
  const instant = new Date(dueAt);
  return `${calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant)} ${clock.format(instant)}`;
}
