import type { Conversion } from "@/lib/fx/types";
import { billConversion, billOriginalAmount } from "./discount";
import { advanceServiceWindow, servicePeriod } from "./period";
import type { Bill, ServiceWindow, SubscriptionsData } from "./types";
export function todayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
/** Stable obligation identity; never depends on payment time or list position. */
export function occurrenceId(billId: string, dueDate: string): string {
  return JSON.stringify([billId, dueDate]);
}

/** Reconcile retained payments with stale cursors without mutating stored records. */
export function unpaidSchedules(data: SubscriptionsData): Bill[] {
  const paid = new Set(data.payments.map((p) => occurrenceId(p.billId, p.dueDate)));
  return data.bills.filter((bill) => !bill.paused).map((bill) => {
    let current = bill;
    while (paid.has(occurrenceId(current.id, current.nextDue))) {
      current = { ...current, nextDue: advanceDue(current), serviceWindow: advanceServiceWindow(current) };
    }
    return current;
  }).sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.id.localeCompare(b.id));
}

/** nextDue is the oldest unpaid occurrence. Never infer debt before it. */
export function unpaidOccurrences(data: SubscriptionsData, through: string): Bill[] {
  const paid = new Set(data.payments.map((p) => occurrenceId(p.billId, p.dueDate)));
  const result: Bill[] = [];
  for (const bill of unpaidSchedules(data)) {
    let current = bill;
    while (current.nextDue <= through || current.nextDue === bill.coverFromLeftoverDue) {
      if (!paid.has(occurrenceId(current.id, current.nextDue))) result.push(current);
      current = { ...current, nextDue: advanceDue(current), serviceWindow: advanceServiceWindow(current) };
    }
  }
  return result.sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.id.localeCompare(b.id));
}

export function advanceDue(bill: Bill): string {
  const [year, month] = bill.nextDue.split("-").map(Number);
  const target = new Date(
    Date.UTC(year, month - 1 + (bill.frequency === "yearly" ? 12 : 1), 1),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(bill.anchorDay, lastDay));
  return target.toISOString().slice(0, 10);
}
export function daysUntil(due: string, today: string): number {
  return Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
}
export function billAmount(bill: Bill): number {
  return !bill.currency || bill.currency === "MNT"
    ? billOriginalAmount(bill)
    : (billConversion(bill)?.convertedAmount ?? NaN);
}
export function estimateLabel(amount: number): string {
  return Number.isFinite(amount)
    ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
        amount,
      ) + " ₮"
    : "Estimate unavailable";
}
export function monthlyCost(bills: Bill[]): number {
  return bills
    .filter((b) => !b.paused)
    .reduce(
      (sum, b) => sum + billAmount(b) / (b.frequency === "yearly" ? 12 : 1),
      0,
    );
}
export function recordPayment(
  data: SubscriptionsData,
  billId: string,
  amount: number,
  paidOn: string,
  expectedDue: string,
  conversion?: Conversion,
  serviceWindow?: ServiceWindow | null,
): SubscriptionsData {
  const bill = data.bills.find((b) => b.id === billId);
  if (
    !bill ||
    bill.paused ||
    bill.nextDue !== expectedDue ||
    data.payments.some((p) => p.billId === billId && p.dueDate === expectedDue) ||
    !Number.isFinite(amount) ||
    amount < 0
  )
    return data;
  const nextDue = advanceDue(bill);
  const chosen = serviceWindow === undefined ? bill.serviceWindow : serviceWindow ?? undefined;
  const current = { ...bill, serviceWindow: chosen };
  const period = servicePeriod(current);
  const nextWindow = advanceServiceWindow(current);
  return {
    ...data,
    updatedAt: new Date().toISOString(),
    bills: data.bills.map((b) => {
      if (b.id !== billId) return b;
      const next: Bill = { ...b, nextDue, coverFromLeftoverDue: undefined, serviceWindow: nextWindow };
      if (!nextWindow) delete next.serviceWindow;
      return next;
    }),
    payments: [
      ...data.payments,
      {
        conversion: conversion ? billConversion({ ...bill, conversion }) : undefined,
        id: crypto.randomUUID(),
        billId,
        occurrenceId: occurrenceId(billId, bill.nextDue),
        name: bill.name,
        amount,
        dueDate: bill.nextDue,
        paidOn,
        nextDue,
        coverFromLeftoverDue: bill.coverFromLeftoverDue,
        ...(period ? { periodStart: period.start, periodEnd: period.end } : {}),
        previousServiceWindow: bill.serviceWindow ?? null,
      },
    ],
  };
}
export function undoPayment(
  data: SubscriptionsData,
  paymentId: string,
): SubscriptionsData {
  const payment = data.payments.find((p) => p.id === paymentId);
  if (!payment) return data;
  const latest = data.payments
    .filter((p) => p.billId === payment.billId)
    .at(-1);
  const bill = data.bills.find((b) => b.id === payment.billId);
  if (latest?.id !== payment.id || !bill || bill.nextDue !== payment.nextDue)
    return data;
  return {
    ...data,
    updatedAt: new Date().toISOString(),
    bills: data.bills.map((b) => {
      if (b.id !== bill.id) return b;
      const restored: Bill = {
        ...b,
        nextDue: payment.dueDate,
        coverFromLeftoverDue: payment.coverFromLeftoverDue === payment.dueDate
          ? payment.coverFromLeftoverDue
          : undefined,
      };
      if (payment.previousServiceWindow !== undefined) {
        if (payment.previousServiceWindow) restored.serviceWindow = payment.previousServiceWindow;
        else delete restored.serviceWindow;
      }
      return restored;
    }),
    payments: data.payments.filter((p) => p.id !== paymentId),
  };
}
