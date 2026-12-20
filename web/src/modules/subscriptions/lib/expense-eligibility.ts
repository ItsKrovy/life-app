import { canEditExpenseCategory } from "@/modules/spend/lib/expense-eligibility";
import type { Expense } from "@/modules/spend/types";
import { validDate } from "./types";

export function isBillLinkableExpense(expense: Expense) {
  return canEditExpenseCategory(expense) && !expense.refundedAt && !expense.billLinkedExpense
    && Number.isFinite(expense.amount) && expense.amount > 0 && validDate(expense.date);
}
