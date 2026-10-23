import type { AppData } from "@/modules/spend/types";
import { recordSelfTaxTransfer } from "@/modules/spend/lib/self-tax-transfer";
import type { PlannerSettings } from "./defaults";
import { pendingSavingsReminders } from "./reminders";

/** Replays durable companion operations after reload, reconnection, or a partial save. */
export function reconcileRecordedTransfers(data: AppData, settings: PlannerSettings, now = new Date()): AppData {
  let next = data;
  // Older receipts lack the companion operation; use their recorded cycle once.
  const legacy = pendingSavingsReminders(data, { ...settings, depositHistory: [] }, now);
  for (const receipt of settings.depositHistory) {
    if (receipt.reminderKind !== "transfer" || !receipt.sourceId || receipt.amount <= 0) continue;
    const reminder = legacy.find((r) => r.id === receipt.sourceId);
    const op = receipt.selfTaxTransfer ?? (reminder?.cycleEntryId
      ? { cycleEntryId: reminder.cycleEntryId, accrued: reminder.suggestedAmount } : undefined);
    if (!op) continue;
    next = recordSelfTaxTransfer(next, { ...op, sourceId: receipt.sourceId,
      amount: receipt.amount, date: receipt.date }, now);
  }
  return next;
}

