import { planningOffset, switchReceipt, type SwitchReceipt } from "./bank-switch";
import { differenceInCalendarDays, endOfMonth, format, parseISO, startOfDay } from "date-fns";
import {
  addExpense,
  applyBankBalance,
  retargetStartBalance,
} from "./apply-expense";
import { applyNewBalance } from "./archive";
import type { BillMatch } from "@/modules/subscriptions/lib/reserve";
import {
  DEFAULT_PAYDAY,
  isReservedExpense,
  isSavingsExpense,
  isSelfTaxExpense,
  isTrackingEnabled,
  usesDifferentSource,
  type AppData,
  type Expense,
} from "../types";
import { belongsToCycle, latestRevenue, nextSalaryCreditAfter, resolveEndDate, survivalSnapshot } from "./revenue";
import { compareBankTransactions, isLoanDisbursement, refreshDailyBalances, validBankDate } from "./bank-ledger";
import type { BankTransaction } from "../types";
import { categoryForSmsRemarks } from "./categories";

export type IncomingSms = {
  bankSwitchId?: string;
  bankSwitchCorrectionId?: string;
  sender?: string;
  number?: string;
  message?: string;
  timestamp?: string;
};

export type SmsIngestSource = "relay" | "balance-refresh";

export type ParsedDebit = {
  amount: number;
  date: string;
  remarks: string;
  balance: number;
};

export type ApplySmsSkipped =
  | "awaiting_cycle"
  | "ignored_remarks"
  | "tracking_off"
  | "not_debit"
  | "unparsed"
  | "credit"
  | "bank_switch"
  | "inactive_bank"
  | "defer";

export type ApplySmsResult = {
  data: AppData;
  expense: Expense | null;
  duplicate: boolean;
  skipped?: ApplySmsSkipped;
  startedCycle?: boolean;
  transaction?: BankTransaction;
  /** Set when this debit should also record a bill payment. */
  billPayment?: BillMatch & { amount: number; paidOn: string };
};

/** @deprecated use ApplySmsResult */
export type ApplyDebitSmsResult = ApplySmsResult;

const SEEN_SMS_CAP = 200;
const SMS_TIMESTAMP_DRIFT_MS = 5_000;
const MIN_CYCLE_CREDIT = 2_500_000;
const CYCLE_CREDIT_FIRST_DAY = 22;
const CYCLE_CREDIT_LAST_DAY = 26;

function parseMoney(raw: string): number {
  return Number(raw.replace(/,/g, ""));
}

/** TDB omits time/remarks; receive time distinguishes identical same-day receipts. */
export function smsKeyFromMessage(message: string, timestamp?: string): string {
  let text = message.trim();
  const received = timestamp ? new Date(/^\d{13}$/.test(timestamp) ? Number(timestamp) : timestamp) : null;
  if (/^TDB:/i.test(text) && received && Number.isFinite(received.getTime())) {
    text += `\n${received.toISOString()}`;
  }
  // FNV-1a keeps retries stable and preserves existing Golomt keys.
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sms:${(hash >>> 0).toString(16)}`;
}

export function isDebitMessage(message: string): boolean {
  return /has been debited/i.test(message) || parseTdbMessage(message)?.credited === false;
}

export function isCreditMessage(message: string): boolean {
  return /has been credited/i.test(message) || parseTdbMessage(message)?.credited === true;
}

type ParsedBankSms = ParsedDebit & { credited: boolean };

function parseTdbMessage(text: string): ParsedBankSms | null {
  const match = text.trim().match(
    /^TDB:\s*Tanii\s+\d+\s+(dansand|dansnaas)\s+(-?)((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\s+MNT\s+(orlogo|zarlaga)\s+hiigdej\s+bolomjit\s+uldegdel\s+((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\s+bolloo\.\s*(\d{2})\.(\d{2})\.(\d{2})\.?$/i,
  );
  if (!match) return null;
  const credited = match[1]!.toLowerCase() === "dansand";
  if (credited ? match[2] !== "" || match[4]!.toLowerCase() !== "orlogo"
    : match[2] !== "-" || match[4]!.toLowerCase() !== "zarlaga") return null;
  const amount = parseMoney(match[3]!);
  const balance = parseMoney(match[5]!);
  const date = `20${match[8]}-${match[6]}-${match[7]}`;
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(balance) || !validBankDate(date)) return null;
  // This template supplies no merchant/transfer/salary remarks. Leave them empty
  // so classification rules cannot infer information the bank did not send.
  return { amount, balance, date, remarks: "", credited };
}

function parseBankMessage(text: string): ParsedBankSms | null {
  if (/^\s*TDB:/i.test(text)) return parseTdbMessage(text);
  const match = text.match(
    /has been (debited|credited) with\s+([\d,]+\.\d{2}).*?Date:\s*(\d{4}-\d{2}-\d{2}).*?Remarks:\s*(.+?)\s*Balance:\s*([\d,]+\.\d{2})/is,
  );
  if (!match) return null;
  const amount = parseMoney(match[2]!);
  const balance = parseMoney(match[5]!);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (!Number.isFinite(balance) || balance < 0) return null;
  if (!validBankDate(match[3])) return null;
  return {
    amount,
    date: match[3]!,
    remarks: match[4]!.replace(/,$/, "").trim(),
    balance,
    credited: match[1]!.toLowerCase() === "credited",
  };
}

function asParsedDebit(parsed: ParsedBankSms): ParsedDebit {
  return {
    amount: parsed.amount,
    date: parsed.date,
    remarks: parsed.remarks,
    balance: parsed.balance,
  };
}

export function parseDebit(text: string): ParsedDebit | null {
  const parsed = parseBankMessage(text);
  if (!parsed || parsed.credited) return null;
  return asParsedDebit(parsed);
}

export function parseCredit(text: string): ParsedDebit | null {
  const parsed = parseBankMessage(text);
  if (!parsed || !parsed.credited) return null;
  return asParsedDebit(parsed);
}

export function cycleEndDateFromPayday(
  payday: number,
  now = new Date(),
): string {
  const day =
    Number.isFinite(payday) && payday >= 1 && payday <= 31
      ? payday
      : DEFAULT_PAYDAY;
  return format(nextSalaryCreditAfter(startOfDay(now), day), "yyyy-MM-dd");
}

/** Own-account transfers, not merchant spend. */
export function isOwnAccountTransfer(remarks: string): boolean {
  return (
    /ooriin\s+dans\s+khoor/i.test(remarks) ||
    /own\s*acc(ount)?/i.test(remarks)
  );
}

/** Loan repayment via POS — recorded outside the spending limit. */
export function isLoanPaymentRemarks(remarks: string): boolean {
  return /\bMONPAPOS\b/i.test(remarks);
}

/** Bank remarks identifying a savings transfer, including plain "saving". */
export function isSavingsTransferRemarks(remarks: string): boolean {
  return /\bsavings?\b/i.test(remarks);
}

export function smsKeyAlreadySeen(data: AppData, smsKey: string): boolean {
  if (data.bankTransactions?.some((row) => row.id === smsKey)) return true;
  if (data.expenses.some((e) => e.smsKey === smsKey)) return true;
  if ((data.seenSmsKeys ?? []).includes(smsKey)) return true;
  for (const archive of data.archives ?? []) {
    if (archive.expenses.some((e) => e.smsKey === smsKey)) return true;
  }
  return false;
}

function rememberSeenSmsKey(data: AppData, smsKey: string): string[] {
  const next = [
    ...(data.seenSmsKeys ?? []).filter((key) => key !== smsKey),
    smsKey,
  ];
  return next.length > SEEN_SMS_CAP ? next.slice(-SEEN_SMS_CAP) : next;
}

function findExpenseBySmsKey(data: AppData, smsKey: string): Expense | undefined {
  const live = data.expenses.find((e) => e.smsKey === smsKey);
  if (live) return live;
  for (const archive of data.archives ?? []) {
    const found = archive.expenses.find((e) => e.smsKey === smsKey);
    if (found) return found;
  }
  return undefined;
}

function findUnlinkedReserved(
  expenses: Expense[],
  parsed: ParsedDebit,
  bill?: BillMatch | null,
): Expense | undefined {
  const amount = Math.round(parsed.amount);
  const pool = expenses.filter(
    (expense) =>
      isReservedExpense(expense) &&
      !usesDifferentSource(expense) &&
      !expense.smsKey &&
      (!bill || expense.billId === bill.billId) &&
      Math.round(expense.amount) === amount &&
      expense.date === parsed.date,
  );
  const remarks = parsed.remarks.toLowerCase();
  return (
    pool.find((expense) => remarks.includes(expense.note.trim().toLowerCase())) ??
    (pool.length === 1 ? pool[0] : undefined)
  );
}

function findUnlinkedTransfer(
  expenses: Expense[],
  parsed: ParsedDebit,
): Expense | undefined {
  const amount = Math.round(parsed.amount);
  const pool = expenses.filter(
    (e) =>
      !e.smsKey &&
      !usesDifferentSource(e) &&
      Math.round(e.amount) === amount &&
      Math.abs(differenceInCalendarDays(parseISO(e.date), parseISO(parsed.date))) <= 3 &&
      (isSavingsExpense(e) || isSelfTaxExpense(e)),
  );
  const sameDay = pool.filter((e) => e.date === parsed.date);
  return sameDay.length === 1 ? sameDay[0] : pool.length === 1 ? pool[0] : undefined;
}

export function applyDebitSms(
  data: AppData,
  parsed: ParsedDebit,
  message: string,
  now = new Date(),
  bill?: BillMatch | null,
  smsKey = smsKeyFromMessage(message),
): ApplyDebitSmsResult {
  if (smsKeyAlreadySeen(data, smsKey)) {
    return {
      data,
      expense: findExpenseBySmsKey(data, smsKey) ?? null,
      duplicate: true,
    };
  }

  const transferRemarks = isOwnAccountTransfer(parsed.remarks) || isSavingsTransferRemarks(parsed.remarks);
  const loanRemarks = isLoanPaymentRemarks(parsed.remarks);
  // A configured remark is an explicit bill rule, including MONPAPOS. Keep
  // legacy name/amount guesses from consuming unrelated transfers or loans.
  const matchedBill = bill && (bill.matchedBy === "remarks" || (!transferRemarks && !loanRemarks)) ? bill : null;
  const billPayment = matchedBill ? { ...matchedBill, amount: parsed.amount, paidOn: parsed.date } : undefined;
  const snap = survivalSnapshot(data.revenue, data.expenses, now);
  if (snap.awaitingBalance) {
    return {
      data: { ...data, seenSmsKeys: rememberSeenSmsKey(data, smsKey) },
      expense: null,
      duplicate: false,
      skipped: "awaiting_cycle",
      billPayment,
    };
  }

  if (!isTrackingEnabled(data.settings)) {
    const next = applyBankBalance(
      { ...data, seenSmsKeys: rememberSeenSmsKey(data, smsKey) },
      Math.round(parsed.balance),
      now,
      { reconfigureLimits: true, expectedBankChange: -Math.round(parsed.amount) },
    );
    return {
      data: next,
      expense: null,
      duplicate: false,
      skipped: "tracking_off",
      billPayment,
    };
  }

  // Own-account moves are savings transfers. A same-day reserved bill of the
  // same amount must not swallow that SMS.
  const transfer = !matchedBill && transferRemarks;
  const loanPayment = !matchedBill?.essential && loanRemarks;
  if (!transfer && !loanPayment && parsed.remarks.trim()) {
    const reserved = findUnlinkedReserved(data.expenses, parsed, matchedBill);
    if (reserved) {
      const patched = { ...reserved, smsKey };
      const expenses = data.expenses.map((e) => (e.id === reserved.id ? patched : e));
      const next = retargetStartBalance(
        { ...data, expenses }, Math.round(parsed.balance), now,
        { expectedBankChange: 0 },
      );
      return { data: next, expense: patched, duplicate: false,
        billPayment: patched.billOccurrenceId === matchedBill?.occurrenceId ? billPayment : undefined };
    }
  }

  const linked = transfer && !loanPayment ? findUnlinkedTransfer(data.expenses, parsed) : undefined;
  if (linked) {
    const patched = { ...linked, smsKey };
    const expenses = data.expenses.map((e) =>
      e.id === linked.id ? patched : e,
    );
    const next = retargetStartBalance(
      { ...data, expenses },
      Math.round(parsed.balance),
      now,
      {
        expectedBankChange: patched.revenueEntryId || patched.financeAllocation?.countedCashAmount !== undefined
          ? 0 : -Math.round(parsed.amount),
      },
    );
    return { data: next, expense: patched, duplicate: false };
  }

  const amount = Math.round(parsed.amount);
  const settleEssential = matchedBill?.essential ? matchedBill : null;
  const category = loanPayment ? "bills" : transfer ? "savings" : matchedBill ? "bills" : categoryForSmsRemarks(data.settings, parsed.remarks);

  const added = addExpense(data, {
    amount,
    category,
    kind: loanPayment ? "loan" : transfer ? "savings" : settleEssential ? "reserved" : matchedBill ? "spend" : undefined,
    note: parsed.remarks,
    date: parsed.date,
    createdAt: now.toISOString(),
    smsKey,
    billId: settleEssential?.billId,
    billOccurrenceId: settleEssential?.occurrenceId,
  }, now);

  let next = added.data;
  let expense = added.expense;
  if (matchedBill) {
    expense = { ...expense, billId: matchedBill.billId, billOccurrenceId: matchedBill.occurrenceId };
    next = { ...next, expenses: [expense, ...data.expenses] };
  }
  next = applyBankBalance(next, Math.round(parsed.balance), now, {
    expectedBankChange: transfer || loanPayment ? -amount : 0,
    reconfigureLimits: transfer || loanPayment,
  });
  return {
    data: next,
    expense,
    duplicate: false,
    billPayment,
  };
}

function applyBankCreditSms(
  data: AppData,
  parsed: ParsedDebit,
  message: string,
  now: Date,
  smsKey: string,
  occurredAt: string,
  actualBalance: number,
): ApplySmsResult {
  const amount = Math.round(parsed.balance);
  const day = Number(parsed.date.slice(-2));
  const windowStart = `${parsed.date.slice(0, 8)}${CYCLE_CREDIT_FIRST_DAY}`;
  // The original balance date survives resets of the live spending window.
  const currentCycle = latestRevenue(data.revenue);
  if (
    isLoanDisbursement(parsed.remarks) || parsed.amount < MIN_CYCLE_CREDIT || Math.round(actualBalance) <= 0 ||
    day < CYCLE_CREDIT_FIRST_DAY || day > CYCLE_CREDIT_LAST_DAY ||
    (currentCycle && currentCycle.receivedOn >= windowStart)
  ) {
    return applyCreditSms(data, parsed, message, now, smsKey);
  }

  const endDate = cycleEndDateFromPayday(data.revenue.payday, endOfMonth(parseISO(parsed.date)));
  if (endDate <= format(now, "yyyy-MM-dd")) {
    return applyCreditSms(data, parsed, message, now, smsKey);
  }
  // Capture fees revealed by a salary SMS before resetting the cycle. Keep the
  // previous cycle's planning settings; only carry over the lifetime counter.
  const previousEnd = data.revenue.endDate === parsed.date ? resolveEndDate(data.revenue, now) : null;
  const reconciled = retargetStartBalance(data, amount, previousEnd ?? now, {
    expectedBankChange: Math.round(parsed.amount),
  });
  const next = applyNewBalance(data, {
    amount: Math.round(actualBalance),
    endDate,
    receivedOn: parsed.date,
    spendFrom: parsed.date,
    createdAt: occurredAt,
    openingBalance: actualBalance,
    saveThisMonth: false,
    now,
  });

  return {
    data: {
      ...next,
      missingAmounts: reconciled.missingAmounts,
      seenSmsKeys: rememberSeenSmsKey(next, smsKey),
    },
    expense: null,
    duplicate: false,
    startedCycle: true,
  };
}

/**
 * Non-salary credit: raise remaining to the bank balance and rebuild
 * the daily limit / recovery. Does not start a cycle and does not log spend.
 */
export function applyCreditSms(
  data: AppData,
  parsed: ParsedDebit,
  message: string,
  now = new Date(),
  smsKey = smsKeyFromMessage(message),
): ApplySmsResult {
  if (smsKeyAlreadySeen(data, smsKey)) {
    return {
      data,
      expense: findExpenseBySmsKey(data, smsKey) ?? null,
      duplicate: true,
    };
  }

  const snap = survivalSnapshot(data.revenue, data.expenses, now);
  if (snap.awaitingBalance) {
    return {
      data: { ...data, seenSmsKeys: rememberSeenSmsKey(data, smsKey) },
      expense: null,
      duplicate: false,
      skipped: "awaiting_cycle",
    };
  }

  const next = applyBankBalance(
    { ...data, seenSmsKeys: rememberSeenSmsKey(data, smsKey) },
    Math.round(parsed.balance),
    now,
    { reconfigureLimits: true, expectedBankChange: Math.round(parsed.amount) },
  );
  return {
    data: next,
    expense: null,
    duplicate: false,
    skipped: "credit",
  };
}

/** Record all bank money movements independently of spending/cycle tracking. */
export function applySms(
  data: AppData,
  message: string,
  now = new Date(),
  bill?: BillMatch | null,
  timestamp?: string,
  receivedAt = now,
  source: SmsIngestSource = "relay",
  sender?: string,
  bankSwitchId?: string,
): ApplySmsResult {
  const parsed = parseBankMessage(message);
  if (!parsed) {
    const skipped = isCreditMessage(message) || isDebitMessage(message) ? "unparsed" : "not_debit";
    return { data, expense: null, duplicate: false, skipped };
  }
  const id = smsKeyFromMessage(message, timestamp);
  const suppliedTime = timestamp ? new Date(/^\d{13}$/.test(timestamp) ? Number(timestamp) : timestamp) : null;
  const occurredAt = suppliedTime && Number.isFinite(suppliedTime.getTime()) ? suppliedTime.toISOString() : receivedAt.toISOString();
  const direction = parsed.credited ? "income" : "expense";
  const transactions = data.bankTransactions ?? [];
  const latest = transactions[0];
  let existing = transactions.find((row) => row.id === id);
  if (!existing && /^\s*TDB:/i.test(message)) {
    // The inbox receive time and SMS service-center time can differ slightly.
    // Compare neighboring receipts only, so a separate movement between two
    // identical messages keeps both. Rebuild the hash to match the account too.
    const matches = (row: BankTransaction) =>
      row.date === parsed.date &&
      (row.id === smsKeyFromMessage(message, row.occurredAt) || row.id === smsKeyFromMessage(message));
    if (suppliedTime && Number.isFinite(suppliedTime.getTime())) {
      const index = transactions.findIndex((row) => row.date < parsed.date ||
        (row.date === parsed.date && row.occurredAt <= occurredAt));
      const before = index === -1 ? transactions.length - 1 : index - 1;
      const after = index === -1 ? undefined : transactions[index];
      existing = [transactions[before], after].find((row) => row && (source === "balance-refresh") !== Boolean(row.viaBalanceRefresh) &&
        Math.abs(Date.parse(row.occurredAt) - suppliedTime.getTime()) <= SMS_TIMESTAMP_DRIFT_MS && matches(row));
    } else if (source === "balance-refresh" && latest && matches(latest)) {
      existing = latest;
    }
  }
  if (existing || smsKeyAlreadySeen(data, id)) {
    return { data, expense: findExpenseBySmsKey(data, existing?.id ?? id) ?? null,
      duplicate: true, transaction: existing };
  }
  if (data.bankSwitch) {
    const receipt: SwitchReceipt = { id, amount: parsed.amount, balance: parsed.balance,
      date: parsed.date, occurredAt, recordedAt: receivedAt.toISOString() };
    const inboxRecovery = source === "balance-refresh" && bankSwitchId === data.bankSwitch.id &&
      data.bankSwitch.status === "pending";
    const action = switchReceipt(data.bankSwitch, receipt, /^\s*TDB:/i.test(message), parsed.credited, sender, inboxRecovery);
    if (action === "incoming" || action === "outgoing") {
      if (!suppliedTime || !Number.isFinite(suppliedTime.getTime()))
        return { data, expense: null, duplicate: false, skipped: "defer" };
      return { data: { ...data, bankSwitch: { ...data.bankSwitch, [action]: receipt } },
        expense: null, duplicate: false, skipped: "bank_switch" };
    }
    if (action) return { data, expense: null, duplicate: action === "duplicate",
      skipped: action === "duplicate" ? "bank_switch" : action };
  }
  const transaction: BankTransaction = {
    id, direction, amount: parsed.amount, balance: parsed.balance, date: parsed.date,
    note: parsed.remarks, occurredAt,
    recordedAt: receivedAt.toISOString(),
    ...(source === "balance-refresh" ? { viaBalanceRefresh: true } : {}),
    sequence: transactions.reduce((max, row) => Math.max(max, row.sequence ?? 0), 0) + 1,
  };
  // A delayed relay may fill history, but must not reset the live budget to an old SMS.
  const opening = latestRevenue(data.revenue);
  const historical = (latest && compareBankTransactions(transaction, latest) < 0)
    || (opening && !belongsToCycle(opening, transaction.date, occurredAt));
  let result: ApplySmsResult = { data, expense: null, duplicate: false };
  if (!historical) {
    const offset = opening ? planningOffset(data.bankSwitch, opening.id, occurredAt) : 0;
    const planning = offset ? { ...parsed, balance: Math.round((parsed.balance - offset) * 100) / 100 } : parsed;
    result = parsed.credited
      ? applyBankCreditSms(data, planning, message, now, id, occurredAt, parsed.balance)
      : applyDebitSms(data, planning, message, now, bill, id);
  }
  // Capture the reconciliation result once. Replaying adjacent balances after edits,
  // late deliveries or cycle resets would invent differences never added to the total.
  const missing = (result.data.missingAmounts ?? 0) - (data.missingAmounts ?? 0);
  if (missing > 0) transaction.missingAmount = missing;
  const bankTransactions = [transaction, ...transactions].sort((a, b) => compareBankTransactions(b, a));
  return { ...result, transaction, data: { ...result.data, bankTransactions,
    dailyBalances: refreshDailyBalances(bankTransactions, data.dailyBalances ?? [], receivedAt.toISOString()) } };
}
