import { addExpense } from "./apply-expense";
import {
  isReservedExpense,
  isSavingsExpense,
  isSelfTaxExpense,
  usesDifferentSource,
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
    !usesDifferentSource(expense) &&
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
    return {
      ...data,
      expenses: data.expenses.map((expense) =>
        expense.id === existing.id ? patched : expense,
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
  function unlink(expense: Expense): Expense {
    const patched: Expense = { ...expense, kind: expense.kind === "loan" ? "loan" : "spend" };
    delete patched.billLinkedExpense;
    delete patched.billLinkOperationId;
    delete patched.billId;
    delete patched.billOccurrenceId;
    return patched;
  }
  const existing = data.expenses.find((expense) => expense.billOccurrenceId === occurrenceId);
  if (!existing) {
    // Quick commands can select an expense from a closed cycle.
    const archive = data.archives.find(item => item.expenses.some(row => row.billLinkedExpense && row.billOccurrenceId === occurrenceId));
    if (!archive) return data;
    const expenses = archive.expenses.map(row => row.billOccurrenceId === occurrenceId ? unlink(row) : row);
    return { ...data, archives: data.archives.map(item => item === archive ? { ...item, expenses } : item) };
  }
  if (existing.smsKey || existing.billLinkedExpense) {
    return {
      ...data,
      expenses: data.expenses.map((expense) =>
        expense.id === existing.id ? unlink(expense) : expense,
      ),
    };
  }
  return {
    ...data,
    expenses: data.expenses.filter((expense) => expense.id !== existing.id),
  };
}
