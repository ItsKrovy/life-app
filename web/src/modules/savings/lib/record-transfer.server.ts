import { modifyDocument } from "@/lib/db/storage";
import { ProtocolError } from "@/lib/storage-protocol";
import type { PlannerSettings } from "./defaults";
import { recordSavingsTransaction, RETIREMENT_ACCOUNT_ID, savingsMoney, type SavingsTransaction } from "./goals";
import { PLANNER_BLOB_PATH, plannerSettingsFromDocument } from "./planner-blob";

export async function updatePlanner(operationId: string, update: (settings: PlannerSettings) => PlannerSettings | Promise<PlannerSettings>) {
  await modifyDocument(PLANNER_BLOB_PATH, async (row) => {
    const current = row && plannerSettingsFromDocument(row.payload);
    if (!current) throw new ProtocolError(404, "Set up Savings on the web first.");
    const settings = await update(current);
    if (settings === current) return { save: null, value: null };
    const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
    return { save: { payload: { updatedAt: updatedAt.toISOString(), settings }, updatedAt }, value: null };
  }, "ui", operationId);
}

export function recordTransfer(settings: PlannerSettings, transfer: SavingsTransaction, expenseId?: string): PlannerSettings {
  const retirement = transfer.accountId === RETIREMENT_ACCOUNT_ID;
  const existing = (retirement ? settings.depositHistory : settings.goals.transactions).find(({ id }) => id === transfer.id);
  if (existing) {
    if (existing.amount !== transfer.amount || existing.date !== transfer.date || (existing.note ?? "") !== transfer.note
      || ("accountId" in existing && existing.accountId !== transfer.accountId))
      throw new ProtocolError(409, "This savings operation was already used.");
    return settings;
  }
  if (retirement) {
    if (!Number.isFinite(settings.balance)) throw new ProtocolError(400, "Check your retirement balance on the web.");
    const balance = savingsMoney(settings.balance + transfer.amount);
    if (transfer.amount < 0 && balance < 0)
      throw new ProtocolError(400, "You cannot withdraw more than this account's balance.");
    const { id, amount, date, note } = transfer;
    return { ...settings, balance, depositHistory: [{ id, amount, date, note,
      ...(expenseId ? { source: "spend" as const, sourceId: expenseId } : { source: "manual" as const }),
    }, ...settings.depositHistory] };
  }
  try {
    return { ...settings, goals: recordSavingsTransaction(settings.goals,
      expenseId ? { ...transfer, sourceExpenseId: expenseId } : transfer) };
  } catch (error) {
    throw new ProtocolError(400, error instanceof Error ? error.message : "Check the account, date, and amount.");
  }
}
