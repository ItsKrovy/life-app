import type { Conversion, FxStatus } from "@/lib/fx/types";
import { hourlyOccurrenceId, hourlyRefill, refreshHourlyDue, type HourlyCredit } from "./hourly";
export const categories = [
  "Utilities",
  "Internet & phone",
  "Entertainment",
  "Software",
  "Home",
  "Other",
] as const;
export type Category = (typeof categories)[number];
export const billCategoryLabels: Record<Category, string> = {
  Utilities: "Ахуйн үйлчилгээ",
  "Internet & phone": "Интернэт, утас",
  Entertainment: "Үзвэр үйлчилгээ",
  Software: "Программ хангамж",
  Home: "Гэр ахуй",
  Other: "Бусад",
};
export const billFrequencyLabels: Record<Bill["frequency"], string> = {
  monthly: "Сар бүр",
  yearly: "Жил бүр",
  hourly: "Hourly",
};
export type ServiceWindow =
  | { kind: "prepaid" | "postpaid" | "calendar" | "previous-calendar" }
  | { kind: "custom"; start: string; end: string; startDay: number; endDay: number };
export type ElectricityReading = {
  accountCode: string;
  smsId: string;
  receivedAt: string;
  balance: number;
  /** Set only when this reading priced this unpaid occurrence. */
  dueDate?: string;
};
export type ElectricityInvoice = ElectricityReading & { cycleEnd: string; dueDate: string };
export type Bill = {
  id: string;
  name: string;
  amount: number;
  /** Temporary percentage off occurrences due in [startsOn, endsOn). Base amount is retained. */
  discount?: BillDiscount;
  currency?: string;
  conversion?: Conversion;
  category: Category;
  frequency: "monthly" | "yearly" | "hourly";
  hourlyCredit?: HourlyCredit;
  nextDue: string;
  coverFromLeftoverDue?: string;
  serviceWindow?: ServiceWindow;
  anchorDay: number;
  paused: boolean;
  autopay: boolean;
  /** Mandatory cost held out of the balance. A charge draws the reserve and skips the spending limit. */
  essential?: boolean;
  /** Text to look for in bank SMS remarks when automatically recording a payment. */
  remarks?: string;
  /** Explicit linkage for balance replies from 137004. */
  electricityAccountCode?: string;
  electricityReading?: ElectricityReading;
  notes: string;
};
export type BillDiscount = {
  percent: number;
  startsOn: string;
  /** Full price resumes on this date. */
  endsOn: string;
};
export type Payment = {
  occurrenceId?: string;
  hourlyExpense?: { id: string; occurredAt: string; refill?: { amount: string; currency: string } };
  conversion?: Conversion;
  id: string;
  billId: string;
  name: string;
  amount: number;
  dueDate: string;
  paidOn: string;
  nextDue: string;
  coverFromLeftoverDue?: string;
  periodStart?: string;
  periodEnd?: string;
  /** The bill's service rule before this payment. Null means there was none. */
  previousServiceWindow?: ServiceWindow | null;
};
export type SubscriptionsData = {
  fxStatus?: FxStatus;
  electricityInvoices?: ElectricityInvoice[];
  version: 1;
  updatedAt: string;
  bills: Bill[];
  payments: Payment[];
};
export function validDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function normalizeBillDiscount(value: unknown): BillDiscount | undefined {
  if (!value || typeof value !== "object") return undefined;
  const discount = value as Partial<BillDiscount>;
  if (typeof discount.percent !== "number" || !Number.isFinite(discount.percent) ||
      discount.percent <= 0 || discount.percent > 100 ||
      !validDate(discount.startsOn) || !validDate(discount.endsOn) ||
      discount.startsOn >= discount.endsOn) return undefined;
  return { percent: discount.percent, startsOn: discount.startsOn, endsOn: discount.endsOn };
}
function dayInMonth(value: unknown, fallback: number): number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 31
    ? (value as number)
    : fallback;
}
export function normalizeElectricityReading(value: unknown, accountCode?: string): ElectricityReading | undefined {
  if (!value || typeof value !== "object" || !accountCode) return undefined;
  const reading = value as Partial<ElectricityReading>;
  if (reading.accountCode !== accountCode || typeof reading.smsId !== "string" ||
      reading.smsId.length > 256 || !reading.smsId || typeof reading.receivedAt !== "string" ||
      !Number.isFinite(Date.parse(reading.receivedAt)) || typeof reading.balance !== "number" ||
      !Number.isFinite(reading.balance) || reading.balance < 0) return undefined;
  return { accountCode, smsId: reading.smsId, receivedAt: new Date(reading.receivedAt).toISOString(),
    balance: reading.balance, dueDate: validDate(reading.dueDate) ? reading.dueDate : undefined };
}
export function normalizeServiceWindow(value: unknown): ServiceWindow | undefined {
  if (!value || typeof value !== "object") return undefined;
  const window = value as Partial<ServiceWindow> & { start?: unknown; end?: unknown; startDay?: unknown; endDay?: unknown };
  if (
    window.kind === "prepaid" ||
    window.kind === "postpaid" ||
    window.kind === "calendar" ||
    window.kind === "previous-calendar"
  ) return { kind: window.kind };
  if (window.kind !== "custom" || !validDate(window.start) || !validDate(window.end) || window.start > window.end) {
    return undefined;
  }
  return {
    kind: "custom",
    start: window.start,
    end: window.end,
    startDay: dayInMonth(window.startDay, Number(window.start.slice(8))),
    endDay: dayInMonth(window.endDay, Number(window.end.slice(8))),
  };
}
export function createDefaultSubscriptionsData(): SubscriptionsData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    bills: [],
    payments: [],
  };
}
export function normalizeSubscriptionsData(raw: unknown): SubscriptionsData {
  const base = createDefaultSubscriptionsData();
  if (!raw || typeof raw !== "object") return base;
  const data = raw as Partial<SubscriptionsData>;
  const normalized: SubscriptionsData = {
    ...base,
    ...(Array.isArray(data.electricityInvoices) ? {
      electricityInvoices: data.electricityInvoices.flatMap(invoice => {
        const reading = normalizeElectricityReading(invoice, typeof invoice?.accountCode === "string" && /^\d{1,20}$/.test(invoice.accountCode)
          ? invoice.accountCode : undefined);
        if (!reading?.dueDate || reading.balance <= 0 || !validDate(invoice.cycleEnd) ||
          !invoice.cycleEnd.endsWith("-15") || invoice.cycleEnd.slice(0, 7) !== reading.dueDate.slice(0, 7)) return [];
        return [{ ...reading, dueDate: reading.dueDate, cycleEnd: invoice.cycleEnd }];
      }),
    } : {}),
    updatedAt:
      typeof data.updatedAt === "string" ? data.updatedAt : base.updatedAt,
    bills: Array.isArray(data.bills)
      ? data.bills
          .filter(
            (b) =>
              b &&
              typeof b.id === "string" &&
              typeof b.name === "string" &&
              Number.isFinite(b.amount) &&
              b.amount >= 0 &&
              (b.frequency === "hourly" ||
                (validDate(b.nextDue) && (b.frequency === "monthly" || b.frequency === "yearly"))),
          )
          .flatMap((b) => {
            const hourly = b.frequency === "hourly";
            const credit = b.hourlyCredit;
            const forecast = hourly && credit ? hourlyRefill(credit) : null;
            if (hourly && (!forecast || b.amount <= 0)) return [];
            const nextDue = forecast?.nextDue ?? b.nextDue;
            const accountCode = !hourly && typeof b.electricityAccountCode === "string" && /^\d{1,20}$/.test(b.electricityAccountCode.trim())
              ? b.electricityAccountCode.trim() : undefined;
            return [{
              ...b,
              hourlyCredit: forecast ? credit : undefined,
              nextDue,
              currency:
                typeof b.currency === "string" && /^[A-Z]{3}$/.test(b.currency)
                  ? b.currency
                  : "MNT",
              conversion: undefined,
              discount: hourly ? undefined : normalizeBillDiscount(b.discount),
              category: categories.includes(b.category) ? b.category : "Other",
              anchorDay:
                !hourly && Number.isInteger(b.anchorDay) &&
                b.anchorDay >= 1 &&
                b.anchorDay <= 31
                  ? b.anchorDay
                  : Number(nextDue.slice(8)),
              paused: b.paused === true,
              coverFromLeftoverDue:
                !hourly && b.paused !== true && validDate(b.coverFromLeftoverDue) &&
                b.coverFromLeftoverDue === b.nextDue
                  ? b.coverFromLeftoverDue
                  : undefined,
              autopay: b.autopay === true,
              essential: b.essential === true,
              remarks: !hourly && typeof b.remarks === "string" ? b.remarks.trim() : "",
              electricityAccountCode: accountCode,
              electricityReading: normalizeElectricityReading(b.electricityReading, accountCode),
              notes: typeof b.notes === "string" ? b.notes : "",
              serviceWindow: hourly ? undefined : normalizeServiceWindow(b.serviceWindow),
            }];
          })
      : [],
    payments: Array.isArray(data.payments)
      ? data.payments.filter(
          (p) =>
            p &&
            typeof p.id === "string" &&
            typeof p.billId === "string" &&
            typeof p.name === "string" &&
            Number.isFinite(p.amount) &&
            p.amount >= 0 &&
            validDate(p.dueDate) &&
            validDate(p.paidOn) &&
            validDate(p.nextDue),
        ).map((p) => {
          const periodStart = validDate(p.periodStart) ? p.periodStart : undefined;
          const periodEnd = validDate(p.periodEnd) && periodStart && p.periodEnd >= periodStart
            ? p.periodEnd
            : undefined;
          const previous = !("previousServiceWindow" in p) || p.previousServiceWindow === undefined
            ? undefined
            : p.previousServiceWindow == null
              ? null
              : normalizeServiceWindow(p.previousServiceWindow) ?? null;
          const hourlyExpense = typeof p.hourlyExpense?.id === "string" && p.hourlyExpense.id &&
            typeof p.hourlyExpense.occurredAt === "string" && Number.isFinite(Date.parse(p.hourlyExpense.occurredAt))
            ? p.hourlyExpense : undefined;
          return {
            ...p,
            hourlyExpense,
            occurrenceId: hourlyExpense ? hourlyOccurrenceId(p.billId, hourlyExpense.id) : JSON.stringify([p.billId, p.dueDate]),
            coverFromLeftoverDue: validDate(p.coverFromLeftoverDue)
              ? p.coverFromLeftoverDue
              : undefined,
            periodStart: periodStart && periodEnd ? periodStart : undefined,
            periodEnd: periodStart && periodEnd ? periodEnd : undefined,
            ...(previous !== undefined ? { previousServiceWindow: previous } : {}),
          };
        })
      : [],
  };
  normalized.bills = normalized.bills.map(bill => refreshHourlyDue(bill, normalized.payments));
  return normalized;
}
