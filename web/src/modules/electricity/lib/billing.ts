import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import { closedElectricityInvoice } from "@/modules/subscriptions/lib/electricity";
import { cycleBoundary, isCycleEnd } from "./cycle-calendar";
import type { ElectricityData } from "./types";

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

type CycleUsage = {
  from: string;
  to: string;
  cycleStart: string;
  coveredDays: number;
  kwh: number;
  estimated: boolean;
  cycleEstimate?: number;
};
type CycleStatus = "full" | "partial" | "in-progress" | "missing-reading";

export function billingCycles(data: ElectricityData, subscriptions: SubscriptionsData, today: string) {
  const accounts = new Set(subscriptions.bills.flatMap(bill => bill.electricityAccountCode ? [bill.electricityAccountCode] : []));
  const invoices = [...subscriptions.bills.flatMap(bill => bill.electricityReading ? [closedElectricityInvoice(bill.electricityReading)] : []),
    ...(subscriptions.electricityInvoices ?? [])];
  if (!accounts.size) {
    for (const invoice of invoices) if (invoice) accounts.add(invoice.accountCode);
  }
  const billed = new Map(invoices.flatMap(invoice => invoice && accounts.size === 1 && accounts.has(invoice.accountCode)
    ? [[invoice.cycleEnd, invoice.balance] as const] : []));
  const cycles = new Map<string, CycleUsage>();
  for (const { readings } of data.series) {
    for (let index = 1; index < readings.length; index++) {
      const previous = readings[index - 1];
      const current = readings[index];
      const intervalDays = days(previous.date, current.date);
      const intervalKwh = current.kwh - previous.kwh;
      let from = previous.date;
      const boundary = cycleBoundary(from);
      let end = from < boundary ? boundary : cycleBoundary(boundary, 1);
      while (from < current.date) {
        const to = current.date < end ? current.date : end;
        const coveredDays = days(from, to);
        const usage = cycles.get(end) ?? { from, to, cycleStart: cycleBoundary(end, -1), coveredDays: 0, kwh: 0, estimated: false };
        usage.to = to;
        usage.coveredDays += coveredDays;
        usage.kwh += intervalKwh * (coveredDays / intervalDays);
        usage.estimated ||= coveredDays < intervalDays;
        if (to === current.date && isCycleEnd(to)) usage.cycleEstimate = current.cycleEstimate;
        cycles.set(end, usage);
        from = to;
        if (from === end && from < current.date) end = cycleBoundary(end, 1);
      }
    }
  }
  return [...cycles.entries()].reverse().map(([end, usage]) => {
    const cycleDays = days(usage.cycleStart, end);
    const closed = usage.to === end;
    const status: CycleStatus = closed
      ? usage.coveredDays === cycleDays ? "full" : "partial"
      : today <= end ? "in-progress" : "missing-reading";
    return { ...usage, end, status, billed: closed ? billed.get(end) : undefined,
      estimate: status === "partial" ? usage.cycleEstimate ?? usage.kwh * (cycleDays / usage.coveredDays) : undefined };
  });
}
