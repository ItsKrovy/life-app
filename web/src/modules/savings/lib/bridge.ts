/**
 * Public write API other modules may call.
 * Spend uses this so a savings transfer lands in the compound account.
 */
import { setPlannerSettings } from "@/modules/savings/lib/planner-store";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function applySpendTransfer(input: {
  sourceId: string;
  amount: number;
  date: string;
  note: string;
}): void {
  if (!input.sourceId || !Number.isFinite(input.amount) || input.amount <= 0) {
    return;
  }

  setPlannerSettings((prev) => {
    const existing = prev.depositHistory.find(
      (d) => d.source === "spend" && d.sourceId === input.sourceId,
    );
    if (existing) {
      const delta = input.amount - existing.amount;
      return {
        ...prev,
        balance: round2(prev.balance + delta),
        depositHistory: prev.depositHistory.map((d) =>
          d.source === "spend" && d.sourceId === input.sourceId
            ? {
                ...d,
                amount: input.amount,
                date: input.date,
                note: input.note,
              }
            : d,
        ),
      };
    }
    return {
      ...prev,
      balance: round2(prev.balance + input.amount),
      depositHistory: [
        {
          id: crypto.randomUUID(),
          amount: input.amount,
          date: input.date,
          note: input.note,
          source: "spend",
          sourceId: input.sourceId,
        },
        ...prev.depositHistory,
      ],
    };
  });
}

export function removeSpendTransfer(sourceId: string): void {
  if (!sourceId) return;
  setPlannerSettings((prev) => {
    const existing = prev.depositHistory.find(
      (d) => d.source === "spend" && d.sourceId === sourceId,
    );
    if (!existing) return prev;
    return {
      ...prev,
      balance: round2(prev.balance - existing.amount),
      depositHistory: prev.depositHistory.filter(
        (d) => !(d.source === "spend" && d.sourceId === sourceId),
      ),
    };
  });
}

/** Explicit reminder confirmation only; automatic spend reservations do not call this. */
export {
  initializeSavingsReminders,
  completeSavingsReminder,
  skipSavingsReminder,
  reconcileSavingsTransfers,
} from "./reminder-actions";
