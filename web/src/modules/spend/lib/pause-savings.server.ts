import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { ProtocolError } from "@/lib/storage-protocol";
import { calendarDateInTimeZone, nowInTimeZone } from "@/lib/timezone";
import { RETIREMENT_ACCOUNT_ID } from "@/modules/savings/lib/goals";
import { PLANNER_BLOB_PATH, plannerSettingsFromDocument } from "@/modules/savings/lib/planner-blob";
import { recordTransfer, updatePlanner } from "@/modules/savings/lib/record-transfer.server";
import { readSubscriptionsData } from "@/modules/subscriptions/lib/blob";
import { projectSubscriptions } from "@/modules/subscriptions/lib/projection";
import { isSavingsExpense, type AppData, type PauseSavingsHold } from "../types";
import { lifetimeExpenses } from "./archive";
import { addExpense, applyBankBalance } from "./apply-expense";
import { pauseSavingsAvailable, pauseSavingsId, pauseSavingsNote, pauseSavingsReply,
  pendingPauseSavings, type PauseSavingsAction, type PauseSavingsState } from "./pause-savings";
import { survivalSnapshot } from "./revenue";
import { isOwnAccountTransfer, isSavingsTransferRemarks } from "./sms";
import { loadSpendData, SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

const fail = (status: number, message: string): never => { throw new ProtocolError(status, message); };

export function parsePauseSavingsAction(raw: unknown): PauseSavingsAction {
  if (!raw || typeof raw !== "object") return fail(400, pauseSavingsReply.missing);
  const input = raw as Record<string, unknown>;
  const { action, id } = input;
  if (typeof id !== "string" || !pauseSavingsId.test(id)) return fail(400, pauseSavingsReply.missing);
  if (action === "cancel") return { action, id };
  if (action === "confirm" && (input.receiptId === undefined || (typeof input.receiptId === "string" && input.receiptId.length <= 150))) {
    return { action, id, receiptId: input.receiptId as string | undefined };
  }
  if (action === "reserve" && typeof input.amount === "number" && Number.isSafeInteger(input.amount)
    && input.amount > 0 && input.amount <= 1_000_000_000_000 && typeof input.accountId === "string"
    && input.accountId.length > 0 && input.accountId.length <= 100) {
    return { action, id, amount: input.amount, accountId: input.accountId };
  }
  return fail(400, pauseSavingsReply.budget);
}

async function availableAccounts(): Promise<PauseSavingsState["accounts"]> {
  const settings = plannerSettingsFromDocument((await loadDocument(PLANNER_BLOB_PATH))?.payload);
  if (!settings) return [];
  const accounts = settings.goals.accounts.filter((row) => !row.archived)
    .map(({ id, name }) => ({ id, name }));
  if (settings.goals.includeRetirement && Number.isFinite(settings.balance)) {
    accounts.unshift({ id: RETIREMENT_ACCOUNT_ID, name: settings.goals.retirementName });
  }
  return accounts;
}

async function subscriptionsForPause() {
  const data = await readSubscriptionsData();
  return data.bills.some((bill) => !bill.paused && bill.currency && bill.currency !== "MNT") ? projectSubscriptions(data) : data;
}

export function matchingPauseReceipts(data: AppData, hold: PauseSavingsHold, today: string) {
  const heldDate = calendarDateInTimeZone(undefined, new Date(hold.createdAt));
  const used = new Set(data.pauseSavings?.flatMap((row) =>
    (row.status === "recording" || row.status === "done") && row.receiptId ? [row.receiptId] : []) ?? []);
  for (const link of data.bankRefundLinks ?? []) used.add(link.id);
  const expensesBySms = new Map(lifetimeExpenses(data).filter((row) => row.smsKey).map((row) => [row.smsKey, row]));
  return (data.bankTransactions ?? []).filter((row) => {
    if (row.direction !== "expense" || row.amount !== hold.amount || row.date < heldDate || row.date > today
      || Date.parse(row.occurredAt) < Date.parse(hold.createdAt) || used.has(row.id)
      || !isOwnAccountTransfer(row.note) && !isSavingsTransferRemarks(row.note)) return false;
    const expense = expensesBySms.get(row.id);
    return !expense || (isSavingsExpense(expense) && !expense.financeAllocation && !expense.revenueEntryId && !expense.id.startsWith("pause-saving-"));
  });
}

export async function readPauseSavings(): Promise<PauseSavingsState> {
  const instant = new Date();
  const [data, accounts, subscriptions] = await Promise.all([loadSpendData(), availableAccounts(), subscriptionsForPause()]);
  const hold = pendingPauseSavings(data) ?? null;
  const receiptDate = hold?.status === "recording" ? hold.date : null;
  return {
    accounts,
    hold,
    available: pauseSavingsAvailable(data, subscriptions, nowInTimeZone(undefined, instant)),
    receipts: hold?.status === "pending" || (hold?.status === "recording" && !hold.receiptId)
      ? matchingPauseReceipts(data, hold, calendarDateInTimeZone(undefined, instant))
        .filter((row) => receiptDate === null || row.date === receiptDate)
        .map(({ id, date, note }) => ({ id, date, note }))
      : [],
  };
}

function updatePauseSavings<T>(operation: string, update: (data: AppData) => { next: AppData; value: T }) {
  return modifyDocument(SPEND_BLOB_PATH, (row) => {
    const data = spendDataFromDocument(row?.payload);
    const { next, value } = update(data);
    if (next === data) return { save: null, value };
    const updatedAt = new Date(Math.max(Date.now(), (row?.updatedAt.getTime() ?? 0) + 1));
    const timestamp = updatedAt.toISOString();
    return { save: { payload: { updatedAt: timestamp, data: { ...next, updatedAt: timestamp } }, updatedAt }, value };
  }, "ui", `pause-${operation}-${crypto.randomUUID()}`);
}

function replaceHold(data: AppData, row: PauseSavingsHold): AppData {
  return { ...data, pauseSavings: [...(data.pauseSavings ?? []).filter(({ id }) => id !== row.id), row] };
}

export function finalizePauseSavings(data: AppData, hold: PauseSavingsHold, now: Date, instant: Date): AppData {
  if (hold.status !== "recording") return data;
  const expenseId = `pause-saving-${hold.id}`;
  // An SMS arriving after confirmation started may already have moved the cash.
  const late = hold.receiptId ? [] : matchingPauseReceipts(data, hold, hold.date).filter((row) => row.date === hold.date);
  if (late.length > 1) return fail(409, pauseSavingsReply.receipt);
  const receiptId = hold.receiptId ?? late[0]?.id;
  const existing = lifetimeExpenses(data).some((row) => row.id === expenseId || Boolean(receiptId && row.smsKey === receiptId));
  const recorded = existing ? data : addExpense(data, {
    id: expenseId, amount: hold.amount, category: "savings", kind: "savings",
    date: hold.date, note: pauseSavingsNote, smsKey: receiptId, createdAt: instant.toISOString(),
  }, now).data;
  const cash = survivalSnapshot({ ...data.revenue, paydayKeep: 0 }, data.expenses, now, data);
  const debited = !existing && !receiptId && cash.status === "active"
    ? applyBankBalance(recorded, Math.max(0, cash.remaining - hold.amount), now, { reconfigureLimits: true })
    : recorded;
  return replaceHold(debited, { ...hold, status: "done", receiptId });
}

export async function changePauseSavings(input: PauseSavingsAction): Promise<void> {
  const instant = new Date();
  const now = nowInTimeZone(undefined, instant);
  const today = calendarDateInTimeZone(undefined, instant);

  if (input.action === "reserve") {
    const [accounts, subscriptions] = await Promise.all([availableAccounts(), subscriptionsForPause()]);
    await updatePauseSavings("reserve", (data) => {
      const previous = data.pauseSavings?.find((row) => row.id === input.id);
      if (previous) {
        if (previous.accountId !== input.accountId || previous.amount !== input.amount) return fail(409, pauseSavingsReply.busy);
        return { next: data, value: undefined };
      }
      if (!accounts.some(({ id }) => id === input.accountId)) return fail(409, pauseSavingsReply.setup);
      if (pendingPauseSavings(data)) return fail(409, pauseSavingsReply.busy);
      const available = pauseSavingsAvailable(data, subscriptions, now);
      if (available === null || input.amount > available) return fail(409, pauseSavingsReply.budget);
      const next = replaceHold(data, { id: input.id, accountId: input.accountId, amount: input.amount,
        status: "pending", createdAt: instant.toISOString() });
      return { next, value: undefined };
    });
    return;
  }

  if (input.action === "cancel") {
    await updatePauseSavings("cancel", (data) => {
      const hold = data.pauseSavings?.find(({ id }) => id === input.id);
      if (hold?.status === "cancelled") return { next: data, value: undefined };
      if (hold?.status !== "pending") return fail(409, pauseSavingsReply.missing);
      return { next: replaceHold(data, { ...hold, status: "cancelled" }), value: undefined };
    });
    return;
  }

  if (input.receiptId) {
    await updatePauseSavings("link", (data) => {
      const current = data.pauseSavings?.find(({ id }) => id === input.id);
      if (current?.status !== "recording" || current.receiptId) return { next: data, value: undefined };
      if (!matchingPauseReceipts(data, current, current.date).some(({ id, date }) => id === input.receiptId && date === current.date))
        return fail(409, pauseSavingsReply.receipt);
      return { next: replaceHold(data, { ...current, receiptId: input.receiptId }), value: undefined };
    });
  }
  const accounts = await availableAccounts();
  const hold = await updatePauseSavings<PauseSavingsHold>("begin", (data) => {
    const current = data.pauseSavings?.find(({ id }) => id === input.id);
    if (current?.status === "done" || current?.status === "recording") return { next: data, value: current };
    if (current?.status !== "pending") return fail(409, pauseSavingsReply.missing);
    if (!accounts.some(({ id }) => id === current.accountId)) return fail(409, pauseSavingsReply.setup);
    const choices = matchingPauseReceipts(data, current, today);
    const receipt = choices.find(({ id }) => id === input.receiptId);
    if ((input.receiptId && !receipt) || (!input.receiptId && choices.length > 0)) return fail(409, pauseSavingsReply.receipt);
    const recording: PauseSavingsHold = { ...current, status: "recording", date: receipt?.date ?? today, receiptId: receipt?.id };
    return { next: replaceHold(data, recording), value: recording };
  });
  if (hold.status !== "recording") return;

  // Keep the same account, date and ledger entry across retries of either document.
  const transferId = `pause-saving-${hold.id}`;
  await updatePlanner(crypto.randomUUID(), (settings) => recordTransfer(settings, {
    id: transferId, accountId: hold.accountId, amount: hold.amount, date: hold.date, note: pauseSavingsNote,
  }));
  await updatePauseSavings("finish", (data) => {
    const current = data.pauseSavings?.find(({ id }) => id === hold.id);
    const next = current ? finalizePauseSavings(data, current, now, instant) : data;
    return { next, value: undefined };
  });
}
