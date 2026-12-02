import { format } from "date-fns";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import type { SubscriptionsData } from "@/modules/subscriptions/lib/types";
import type { AppData, PauseSavingsHold } from "../types";
import { survivalWithBillHold } from "./bill-hold";
import { billFundingWindow, confidentSpendBuffer, spendingPlanDaily } from "./stats";

export const pauseSavingsId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const pauseSavingsNote = "Хадгаламжид хийсэн шилжүүлэг";
export const pauseSavingsReply = {
  setup: "Идэвхтэй хадгаламжийн зорилго сонгоорой.",
  budget: "Төлбөрийн дараах боломжит дүн өөрчлөгдсөн байна. Шинэ дүнг шалгана уу.",
  busy: "Өмнөх дүнгээ баталгаажуулах эсвэл цуцална уу.",
  missing: "Энэ нөөцөлсөн дүн олдсонгүй.",
  receipt: "Банкны гүйлгээ өөрчлөгдсөн байна. Дахин шалгана уу.",
  recorded: "Шилжүүлэг хадгалагдлаа.",
  retry: "Үйлдлийг дуусгаж чадсангүй. Дахин оролдоход давхар бүртгэхгүй.",
} as const;

export function normalizePauseSavings(raw: unknown): PauseSavingsHold[] {
  if (!Array.isArray(raw)) return [];
  const distinct = new Map<string, PauseSavingsHold>();
  for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const row = value as Partial<PauseSavingsHold>;
    if (typeof row.id !== "string" || !pauseSavingsId.test(row.id) || typeof row.accountId !== "string"
      || !row.accountId.length || row.accountId.length > 100
      || typeof row.amount !== "number" || !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.amount > 1_000_000_000_000
      || typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt))) continue;
    if (row.status === "pending" || row.status === "cancelled") {
      distinct.set(row.id, { id: row.id, accountId: row.accountId, amount: row.amount, createdAt: row.createdAt, status: row.status });
    } else if ((row.status === "recording" || row.status === "done") && typeof row.date === "string"
      && /^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
      distinct.set(row.id, { id: row.id, accountId: row.accountId, amount: row.amount, createdAt: row.createdAt,
        status: row.status, date: row.date, receiptId: typeof row.receiptId === "string" ? row.receiptId : undefined });
    }
  }
  return [...distinct.values()];
}

export function pendingPauseSavings(data: Pick<AppData, "pauseSavings">) {
  return data.pauseSavings?.find((row) => row.status === "pending" || row.status === "recording");
}

export function afterPauseSavings(available: number | null, amount: number): number | null {
  return available === null ? null : Math.max(0, available - amount);
}

export function pauseSavingsBillAdvice<T extends { spendableAfterBills: number | null; safeToSpend: number | null }>(
  bills: T, amount: number,
): T {
  if (!amount) return bills;
  const available = afterPauseSavings(bills.spendableAfterBills, amount);
  return { ...bills, spendableAfterBills: available, safeToSpend: available };
}

export function pauseSavingsAvailable(data: AppData, subscriptions: SubscriptionsData, now: Date) {
  const survival = survivalWithBillHold(data, now, subscriptions);
  if (data.settings.currency !== "MNT" || survival.status !== "active" || !survival.cycleStart || !survival.endDate) return null;
  const buffer = confidentSpendBuffer(survival, data.expenses, spendingPlanDaily(survival, Math.max(0, survival.dailySurvival)), now);
  if (!buffer) return null;
  return pauseSavingsBillAdvice(billAdvice(
    subscriptions, buffer.amount, format(now, "yyyy-MM-dd"), data.settings.currency, buffer.dailyPlan,
    billFundingWindow(survival, buffer, now), {
      startDate: format(survival.cycleStart, "yyyy-MM-dd"),
      endDate: format(survival.endDate, "yyyy-MM-dd"),
    },
  ), pendingPauseSavings(data)?.amount ?? 0).spendableAfterBills;
}

export type PauseSavingsAccount = { id: string; name: string };
export type PauseSavingsState = {
  accounts: PauseSavingsAccount[];
  available: number | null;
  hold: PauseSavingsHold | null;
  receipts: { id: string; date: string; note: string }[];
};

export type PauseSavingsAction =
  | { action: "reserve"; id: string; accountId: string; amount: number }
  | { action: "cancel"; id: string }
  | { action: "confirm"; id: string; receiptId?: string };
