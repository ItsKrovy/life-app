import { addExpense } from "./apply-expense";
import { applySelfTaxOnDelete, applySelfTaxOnUpdate, collectSelfTax, isTaxableExpense, resolveSelfTax } from "./selfTax";
import {
  isReservedExpense,
  isSavingsExpense,
  isSelfTaxExpense,
  type AppData,
  type Expense,
} from "../types";

export type EssentialCharge = {
  billId: string;
  occurrenceId: string;
  name: string;
  amount: number;
  date: string;
  smsKey?: string;
};

function sameCharge(expense: Expense, charge: EssentialCharge): boolean {
  return (
    !isSavingsExpense(expense) &&
    !isSelfTaxExpense(expense) &&
    !expense.refundedAt &&
    !expense.bet &&
    expense.kind !== 'recovery' &&
    !expense.billOccurrenceId &&
    Math.round(expense.amount) === Math.round(charge.amount) &&
    expense.date === charge.date
  );
}

/** Draw the reserve. Reuse a same-day bank row when it is the only match. */
export function applyEssentialCharge(data: AppData, charge: EssentialCharge): AppData {
  if (data.expenses.some((expense) => expense.billOccurrenceId === charge.occurrenceId)) {
    return data;
  }
  const name = charge.name.trim().toLowerCase();
  const pool = data.expenses.filter((expense) => sameCharge(expense, charge) && !isReservedExpense(expense));
  const named = name.length >= 3
    ? pool.filter((expense) => expense.note.toLowerCase().includes(name))
    : [];
  const existing = named[0] ?? (pool.length === 1 ? pool[0] : undefined);
  if (existing) {
    const patched: Expense = {
      ...existing,
      kind: "reserved",
      category: existing.category === "other" ? "bills" : existing.category,
      billId: charge.billId,
      billOccurrenceId: charge.occurrenceId,
      smsKey: existing.smsKey ?? charge.smsKey,
    };
    const { selfTax, taxedAmount } = applySelfTaxOnUpdate(
      resolveSelfTax(data.selfTax),
      existing,
      existing.amount,
      patched,
    );
    return {
      ...data,
      selfTax,
      expenses: data.expenses.map((expense) =>
        expense.id === existing.id ? { ...patched, taxedAmount } : expense,
      ),
    };
  }
  const added = addExpense(data, {
    amount: charge.amount,
    category: "bills",
    kind: "reserved",
    note: charge.name,
    date: charge.date,
    smsKey: charge.smsKey,
    billId: charge.billId,
    billOccurrenceId: charge.occurrenceId,
  });
  return added.data;
}

/** Undo a draw. A bank SMS row goes back to a normal expense; an app-created row is removed. */
export function releaseEssentialCharge(data: AppData, occurrenceId: string): AppData {
  const existing = data.expenses.find((expense) => expense.billOccurrenceId === occurrenceId);
  if (!existing) return data;
  if (existing.smsKey || existing.billLinkedExpense) {
    const patched: Expense = { ...existing, kind: existing.kind === "loan" ? "loan" : "spend", category: existing.category };
    delete patched.billLinkedExpense;
    delete patched.billId;
    delete patched.billOccurrenceId;
    const selfTax = isReservedExpense(existing) && isTaxableExpense(patched)
      ? collectSelfTax(resolveSelfTax(data.selfTax), existing.amount)
      : resolveSelfTax(data.selfTax);
    const taxedAmount = isTaxableExpense(patched) ? existing.amount : undefined;
    return {
      ...data,
      selfTax,
      expenses: data.expenses.map((expense) =>
        expense.id === existing.id ? { ...patched, taxedAmount } : expense,
      ),
    };
  }
  return {
    ...data,
    selfTax: applySelfTaxOnDelete(resolveSelfTax(data.selfTax), existing),
    expenses: data.expenses.filter((expense) => expense.id !== existing.id),
  };
}
