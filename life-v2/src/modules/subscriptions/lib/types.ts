import type { Conversion, FxStatus } from "@/lib/fx/types";
export const categories = [
  "Utilities",
  "Internet & phone",
  "Entertainment",
  "Software",
  "Home",
  "Other",
] as const;
export type Category = (typeof categories)[number];
export type Bill = {
  id: string;
  name: string;
  amount: number;
  currency?: string;
  conversion?: Conversion;
  category: Category;
  frequency: "monthly" | "yearly";
  nextDue: string;
  coverFromLeftoverDue?: string;
  anchorDay: number;
  paused: boolean;
  autopay: boolean;
  notes: string;
};
export type Payment = {
  conversion?: Conversion;
  id: string;
  billId: string;
  name: string;
  amount: number;
  dueDate: string;
  paidOn: string;
  nextDue: string;
  coverFromLeftoverDue?: string;
};
export type SubscriptionsData = {
  fxStatus?: FxStatus;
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
  return {
    ...base,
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
              validDate(b.nextDue) &&
              ["monthly", "yearly"].includes(b.frequency),
          )
          .map((b) => ({
            ...b,
            currency:
              typeof b.currency === "string" && /^[A-Z]{3}$/.test(b.currency)
                ? b.currency
                : "MNT",
            conversion: undefined,
            category: categories.includes(b.category) ? b.category : "Other",
            anchorDay:
              Number.isInteger(b.anchorDay) &&
              b.anchorDay >= 1 &&
              b.anchorDay <= 31
                ? b.anchorDay
                : Number(b.nextDue.slice(8)),
            paused: b.paused === true,
            coverFromLeftoverDue:
              b.paused !== true && validDate(b.coverFromLeftoverDue) &&
              b.coverFromLeftoverDue === b.nextDue
                ? b.coverFromLeftoverDue
                : undefined,
            autopay: b.autopay === true,
            notes: typeof b.notes === "string" ? b.notes : "",
          }))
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
        ).map((p) => ({
          ...p,
          coverFromLeftoverDue: validDate(p.coverFromLeftoverDue)
            ? p.coverFromLeftoverDue
            : undefined,
        }))
      : [],
  };
}
