import type { Conversion } from "@/lib/fx/types";
import type { Bill, SubscriptionsData } from "./types";
export function todayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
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
    ? bill.amount
    : (bill.conversion?.convertedAmount ?? NaN);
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
): SubscriptionsData {
  const bill = data.bills.find((b) => b.id === billId);
  if (
    !bill ||
    bill.paused ||
    bill.nextDue !== expectedDue ||
    !Number.isFinite(amount) ||
    amount < 0
  )
    return data;
  const nextDue = advanceDue(bill);
  return {
    ...data,
    updatedAt: new Date().toISOString(),
    bills: data.bills.map((b) => b.id === billId
      ? { ...b, nextDue, coverFromLeftoverDue: undefined }
      : b),
    payments: [
      ...data.payments,
      {
        conversion,
        id: crypto.randomUUID(),
        billId,
        name: bill.name,
        amount,
        dueDate: bill.nextDue,
        paidOn,
        nextDue,
        coverFromLeftoverDue: bill.coverFromLeftoverDue,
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
    bills: data.bills.map((b) =>
      b.id === bill.id ? {
        ...b,
        nextDue: payment.dueDate,
        coverFromLeftoverDue: payment.coverFromLeftoverDue === payment.dueDate
          ? payment.coverFromLeftoverDue
          : undefined,
      } : b,
    ),
    payments: data.payments.filter((p) => p.id !== paymentId),
  };
}
