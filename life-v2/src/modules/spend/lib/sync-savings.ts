import {
  applySpendTransfer,
  removeSpendTransfer,
} from "@/modules/savings/lib/bridge";
import {
  isSavingsExpense,
  isSelfTaxExpense,
  type Expense,
} from "@/modules/spend/types";

function isTransfer(e: Expense): boolean {
  return isSavingsExpense(e) || isSelfTaxExpense(e);
}

function noteFor(e: Expense): string {
  if (e.note.trim()) return e.note.trim();
  return isSelfTaxExpense(e) ? "Self-tax paid to savings" : "Savings transfer";
}

/**
 * Optional helper if a caller wants to copy spend savings / self-tax rows
 * into the compound planner. Spend no longer calls this on write — deposits
 * are logged by hand in Savings.
 */
export function syncSavingsTransfers(
  prev: Expense[],
  next: Expense[]
): void {
  const prevTransfers = new Map(
    prev.filter(isTransfer).map((e) => [e.id, e] as const)
  );
  const nextTransfers = new Map(
    next.filter(isTransfer).map((e) => [e.id, e] as const)
  );

  for (const [id, expense] of nextTransfers) {
    const before = prevTransfers.get(id);
    if (
      !before ||
      before.amount !== expense.amount ||
      before.date !== expense.date ||
      before.note !== expense.note
    ) {
      applySpendTransfer({
        sourceId: id,
        amount: expense.amount,
        date: expense.date,
        note: noteFor(expense),
      });
    }
  }

  for (const id of prevTransfers.keys()) {
    if (!nextTransfers.has(id)) {
      removeSpendTransfer(id);
    }
  }
}
