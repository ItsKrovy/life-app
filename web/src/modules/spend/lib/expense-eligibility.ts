import type { Expense } from "../types";

export function canEditExpenseCategory(expense: Expense): boolean {
  return typeof expense.category === "string" && expense.category.length > 0
    && (!expense.kind || expense.kind === "spend") && !expense.bet && !expense.billId
    && !expense.billOccurrenceId && expense.category !== "savings" && expense.category !== "self_tax";
}
