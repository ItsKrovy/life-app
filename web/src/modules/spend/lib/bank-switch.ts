import { calendarDateInTimeZone } from "../../../lib/timezone";
import type { AppData, BankTransaction } from "../types";

export const GOLOMT_SENDERS = ["132525", "GolomtBank"] as const;
export type GolomtSender = (typeof GOLOMT_SENDERS)[number];
export type SwitchReceipt = Pick<BankTransaction, "id" | "amount" | "balance" | "occurredAt" | "date" | "recordedAt">;
type TransferDetails = { transfer: number; tdbHeld: number; fee: number; receiptMinute?: string | null };

export type BankSwitch = {
  id: string;
  status: "pending" | "completed" | "reverted";
  cycleId: string;
  startedAt: string;
  expiresAt: string;
  sender: GolomtSender;
  tdb: number;
  opening: number;
  fee: number;
  transfer: number;
  // Retain the original plan and its timestamps. Only the user can replace
  // the expected receipt amounts for an already executed transfer.
  correction?: TransferDetails & { id: string };
  outgoing?: SwitchReceipt;
  incoming?: SwitchReceipt;
  available?: number;
  difference?: number;
  budgetOffset?: number;
  confirmedAt?: string;
  revertedAt?: string;
  // Content addresses only. The original documents never enter client snapshots.
  backups: Record<string, string>;
};

export type BankSwitchCommand = {
  operationId: string;
  cycleId: string;
  switchId?: string | null;
  correctionId?: string | null;
} & (
  | { action: "start"; tdb: number; opening: number; fee: number; sender: GolomtSender }
  | ({ action: "correct"; sender?: GolomtSender | null } & TransferDetails)
  | { action: "confirm"; available: number }
  | { action: "undo" }
);

export const cents = (value: number) => Math.round(value * 100);
export const validMoney = (value: unknown): value is number =>
  typeof value === "number" && value >= 0 && Number.isSafeInteger(cents(value)) && cents(value) / 100 === value;

export function validCorrection(details: TransferDetails) {
  return [details.transfer, details.fee, details.tdbHeld].every(validMoney) && details.transfer > 0 &&
    (details.receiptMinute == null || Number.isFinite(receiptStart(details.receiptMinute))) &&
    Number.isSafeInteger(cents(details.transfer) + cents(details.fee) + cents(details.tdbHeld));
}

// Civil time as displayed by the phone in Ulaanbaatar. Reject normalized dates
// such as February 30, offsets, seconds and browser-local conversions.
function receiptStart(minute: string) {
  if (typeof minute !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(minute)) return NaN;
  const civil = Date.parse(minute + "Z");
  if (!Number.isFinite(civil) || new Date(civil).toISOString().slice(0, 16) !== minute) return NaN;
  return civil - 8 * 3600_000;
}

export function receiptWindow(state: BankSwitch, details: TransferDetails | undefined = state.correction) {
  const start = Date.parse(state.startedAt);
  const end = Date.parse(state.expiresAt);
  if (details?.receiptMinute == null) return { start, end };
  const first = receiptStart(details.receiptMinute);
  if (!Number.isFinite(first) || first < start - 86_400_000 || first >= end) return null;
  return { start: first, end: Math.min(end, first + 10 * 60_000 - 1) };
}

export function correctionMatches(state: BankSwitch, details: TransferDetails) {
  const window = receiptWindow(state, details);
  return !!window && [state.incoming, state.outgoing].every(row => !row ||
    (Date.parse(row.occurredAt) >= window.start && Date.parse(row.occurredAt) <= window.end)) &&
    (!state.outgoing || (state.outgoing.amount === details.transfer && state.outgoing.balance === details.tdbHeld)) &&
    (!state.incoming || state.incoming.amount === details.transfer);
}

export function readBankSwitch(value: BankSwitch | undefined) {
  if (value === undefined) return;
  // Fail closed, including on a future/unsupported state. Dropping an armed
  // switch would route a transfer through salary detection on the next SMS.
  const validReceipt = (row: SwitchReceipt | undefined) => !row ||
    (typeof row.id === "string" && row.id.startsWith("sms:") && validMoney(row.amount) && validMoney(row.balance) &&
      Number.isFinite(Date.parse(row.occurredAt)) && Number.isFinite(Date.parse(row.recordedAt)));
  if (!value || !["pending", "completed", "reverted"].includes(value.status) ||
      !value.id || !value.cycleId || !GOLOMT_SENDERS.includes(value.sender) ||
      ![value.tdb, value.opening, value.fee, value.transfer].every(validMoney) ||
      cents(value.tdb) - cents(value.fee) !== cents(value.transfer) || value.transfer <= 0 ||
      !Number.isFinite(Date.parse(value.startedAt)) || !Number.isFinite(Date.parse(value.expiresAt)) ||
      !value.backups || !validReceipt(value.incoming) || !validReceipt(value.outgoing) ||
      (value.correction !== undefined && (!value.correction || !/^[a-f0-9]{32}$/.test(value.correction.id) ||
        !validCorrection(value.correction) || !correctionMatches(value, value.correction))) ||
      (value.status === "reverted" && !Number.isFinite(Date.parse(value.revertedAt!))) ||
      (value.status === "completed" && (!value.incoming || !value.outgoing ||
        !Number.isFinite(Date.parse(value.confirmedAt!)) || value.incoming.balance !== value.available ||
        !validMoney(value.available) || !Number.isFinite(value.budgetOffset)))) {
    throw new Error("Банк солих төлөвийг шалгана уу.");
  }
  return value;
}

export function switchSender(data: Pick<AppData, "settings" | "bankSwitch">) {
  const state = data.bankSwitch;
  return state && state.status !== "reverted" ? state.sender : data.settings.smsSender;
}

// Once normal Golomt receipts arrive, use the same difference for the rest
// of this cycle only. Never rewrite the bank's reported balances.
export function planningOffset(state: BankSwitch | undefined, cycleId: string, at: string) {
  return state?.status === "completed" && state.cycleId === cycleId && state.incoming &&
    at > state.incoming.occurredAt ? state.budgetOffset ?? 0 : 0;
}

export function switchReceipt(
  state: BankSwitch, receipt: SwitchReceipt, tdb: boolean, credit: boolean, sender?: string,
  inboxRecovery = false,
): "duplicate" | "inactive_bank" | "defer" | "incoming" | "outgoing" | undefined {
  if (state.incoming?.id === receipt.id || state.outgoing?.id === receipt.id) return "duplicate";
  const from = sender?.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  const time = Date.parse(receipt.occurredAt);
  const window = receiptWindow(state);
  const beforeActivation = time < Date.parse(state.startedAt);
  const matches = window && time >= window.start && time <= window.end &&
    (!beforeActivation || inboxRecovery || state.status === "reverted") &&
    time <= Date.parse(receipt.recordedAt) + 60_000 &&
    receipt.date === calendarDateInTimeZone(undefined, new Date(time));
  if (!tdb && credit && state.incoming && receipt.amount === state.incoming.amount &&
      receipt.balance === state.incoming.balance && receipt.date === state.incoming.date &&
      Math.abs(time - Date.parse(state.incoming.occurredAt)) <= 5_000) return "duplicate";
  const transfer = state.correction?.transfer ?? state.transfer;
  const outgoing = tdb && !credit && (state.correction
    ? receipt.amount === transfer && receipt.balance === state.correction.tdbHeld
    : (receipt.amount === transfer && (receipt.balance === 0 || receipt.balance === state.fee)) ||
      (receipt.amount === state.tdb && receipt.balance === 0));
  if (state.status === "reverted") {
    // A retry can carry a slightly different TDB service-centre timestamp.
    if (tdb && matches && outgoing && time <= Date.parse(state.revertedAt!)) return "duplicate";
    if (!tdb && time <= Date.parse(state.revertedAt!)) return "inactive_bank";
    return;
  }
  if (tdb) {
    if (state.status !== "pending" || !matches || !outgoing || from !== "tdb") return "inactive_bank";
    return state.outgoing ? "duplicate" : "outgoing";
  }
  if (from !== state.sender.toLowerCase()) return "inactive_bank";
  if (state.status === "completed") {
    if (beforeActivation || receipt.date < state.incoming!.date || time <= Date.parse(state.incoming!.occurredAt)) return "inactive_bank";
    return;
  }
  if (matches && credit && receipt.amount === transfer && !state.incoming) return "incoming";
  if (beforeActivation || inboxRecovery) return "inactive_bank";
  // Do not acknowledge an unrelated Golomt receipt as delivered. Android's
  // encrypted outbox retries it after confirmation.
  return "defer";
}

// Browser imports, old clients and offline edits cannot arm, retire or rewind
// a switch. Apply this inside the same CAS/row lock as the whole-document save.
export function protectBankSwitch(payload: unknown, previous: unknown): unknown {
  const before = (previous as { data?: AppData })?.data ?? previous as AppData;
  const next = (payload as { data?: AppData })?.data;
  const state = before?.bankSwitch;
  if (!next || typeof next !== "object") {
    if (state || (payload as AppData)?.bankSwitch) throw new Error("bank_switch_conflict");
    return payload;
  }
  if (!state && !next.bankSwitch) return payload;
  if (state?.status === "pending") {
    const original = before.revenue.entries.find(row => row.id === state.cycleId);
    const saved = next.revenue?.entries?.find(row => row.id === state.cycleId);
    if (!original || !saved || saved.amount !== original.amount || saved.receivedOn !== original.receivedOn ||
        saved.openingBalance !== original.openingBalance || saved.createdAt !== original.createdAt ||
        next.revenue.entries.length !== before.revenue.entries.length ||
        next.revenue.endDate !== before.revenue.endDate || next.revenue.spendFrom !== before.revenue.spendFrom ||
        next.revenue.countSpendAfter !== before.revenue.countSpendAfter ||
        (next.archives?.length ?? 0) !== (before.archives?.length ?? 0))
      throw new Error("bank_switch_conflict");
  }
  const { bankSwitch: _ignored, ...data } = next;
  if (state && state.status !== "reverted") data.settings = { ...next.settings, smsSender: state.sender };
  return { ...payload as object, data: state ? { ...data, bankSwitch: state } : data };
}
