import { calendarDateInTimeZone } from "@/lib/timezone";
import { cycleBoundary } from "@/modules/electricity/lib/cycle-calendar";
import type { Bill, ElectricityInvoice, ElectricityReading, SubscriptionsData } from "./types";

export const ELECTRICITY_SMS_NUMBER = "137004";

/** Parse the balance field only; bank account numbers in the suffix are irrelevant. */
export function parseElectricitySms(message: string): { accountCode: string; balance: number } | null {
  const match = message.trim().match(/^KOD:\s*(\d{1,20})\s*,\s*(?:tulburiin\s+uldegdelgui\s+baina|uldegdel:\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*MNT\s+baina)\s*\./i);
  if (!match) return null;
  const balance = match[2] === undefined ? 0 : Number(match[2].replaceAll(",", ""));
  return Number.isFinite(balance) && balance >= 0 && balance <= Number.MAX_SAFE_INTEGER / 100
    ? { accountCode: match[1], balance } : null;
}

/** Preserve the original receive time across HTTP retries, including month boundaries. */
export function electricityReceivedAt(timestamp: string | undefined, instant = new Date()): Date | null {
  if (!timestamp) return null;
  const value = timestamp.trim();
  const milliseconds = /^\d{13}$/.test(value) ? Number(value)
    : /^\d{10}$/.test(value) ? Number(value) * 1000 : null;
  if (milliseconds === null && !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const date = new Date(milliseconds ?? value);
  return Number.isFinite(date.getTime()) && date.getTime() > 0 && date.getTime() <= instant.getTime() + 300_000
    ? date : null;
}

export type ElectricityResult = {
  data: SubscriptionsData;
  billId?: string;
  duplicate?: boolean;
  skipped?: string;
  error?: string;
  updatedBill: boolean;
};

export function closedElectricityInvoice(reading: ElectricityReading): ElectricityInvoice | undefined {
  if (!reading.dueDate || reading.balance <= 0) return undefined;
  const receivedOn = calendarDateInTimeZone(undefined, new Date(reading.receivedAt));
  const cycleEnd = cycleBoundary(receivedOn);
  if (receivedOn < cycleEnd || reading.dueDate.slice(0, 7) !== cycleEnd.slice(0, 7)) return undefined;
  return { ...reading, dueDate: reading.dueDate, cycleEnd };
}

export function applyElectricityBalance(
  data: SubscriptionsData,
  parsed: { accountCode: string; balance: number },
  receivedAt: Date,
  instant = new Date(),
): ElectricityResult {
  const matches = data.bills.filter(b => b.electricityAccountCode === parsed.accountCode);
  const unchanged = { data, updatedBill: false };
  if (!matches.length) return { ...unchanged, error: "No bill linked to this electricity account code" };
  if (matches.length > 1) return { ...unchanged, error: "Multiple bills use this electricity account code" };
  const bill = matches[0];
  const result = { ...unchanged, billId: bill.id };
  if (bill.paused || bill.frequency !== "monthly" || (bill.currency && bill.currency !== "MNT")) {
    return { ...result, error: "Electricity SMS requires an active monthly MNT bill" };
  }
  const at = receivedAt.toISOString();
  const smsId = `electricity:${parsed.accountCode}:${at}:${parsed.balance}`;
  if (bill.electricityReading?.smsId === smsId || data.electricityInvoices?.some(invoice => invoice.smsId === smsId)) {
    return { ...result, duplicate: true };
  }
  if (bill.electricityReading && Date.parse(bill.electricityReading.receivedAt) >= receivedAt.getTime()) {
    return { ...result, skipped: "older electricity reading" };
  }
  const month = calendarDateInTimeZone(undefined, receivedAt).slice(0, 7);
  const paid = data.payments.some(p => p.billId === bill.id && p.dueDate === bill.nextDue);
  // A utility balance has no invoice period. Only price the matching, unpaid month.
  // Never advance the schedule or manufacture a payment from a balance inquiry.
  const updatedBill = parsed.balance > 0 && !paid && bill.nextDue.slice(0, 7) === month;
  const reading: ElectricityReading = { ...parsed, smsId, receivedAt: at,
    dueDate: updatedBill ? bill.nextDue : undefined };
  const invoices = [...(data.electricityInvoices ?? [])];
  // Keep the first accepted invoice amount. Later balance checks may reflect partial payment.
  for (const observation of [bill.electricityReading, reading]) {
    const invoice = observation && closedElectricityInvoice(observation);
    if (invoice && !invoices.some(row => row.accountCode === invoice.accountCode && row.cycleEnd === invoice.cycleEnd)) {
      invoices.push(invoice);
    }
  }
  return {
    billId: bill.id,
    updatedBill,
    skipped: parsed.balance > 0 && !updatedBill ? "electricity reading does not match unpaid month" : undefined,
    data: { ...data, ...(invoices.length ? { electricityInvoices: invoices } : {}), updatedAt: instant.toISOString(), bills: data.bills.map(b => b.id === bill.id
      ? { ...b, amount: updatedBill ? parsed.balance : b.amount, conversion: undefined, electricityReading: reading } : b) },
  };
}

export function electricityStatus(bill: Bill): string | null {
  if (!bill.electricityAccountCode) return null;
  const reading = bill.electricityReading;
  if (!reading) return "Awaiting electricity bill · using estimated amount";
  const checked = calendarDateInTimeZone(undefined, new Date(reading.receivedAt));
  if (reading.balance === 0) return `No outstanding balance on ${checked} · using estimated amount`;
  if (reading.dueDate === bill.nextDue && reading.balance === bill.amount) return `Outstanding balance from SMS · checked ${checked}`;
  return `Awaiting electricity bill · last checked ${checked} · using estimated amount`;
}
