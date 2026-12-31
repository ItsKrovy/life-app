import { format, parseISO } from "date-fns";
import type { MergeArgs } from "@/lib/merge";
import {
  isSavingsExpense,
  isSelfTaxExpense,
  isLoanPaymentExpense,
  isRefundedExpense,
  isRecoveryIncome,
  usesDifferentSource,
  type AppData,
  type CycleArchive,
  type Expense,
  type Loan,
  type Wish,
} from "../types";
import { archivePeriodLabel } from "./archive";
import { currentDailyLimit, latestRevenue, resolveEndDate, survivalSnapshot } from "./revenue";
import {
  paydayKeep,
  savingsReserve,
  spendableAmount,
} from "./savings";
import { isLoanPaid } from "./loans";
import { formatMoney } from "./format";

export type ActionLogSource = "ui" | "sms" | "cron" | "api" | "system";

export type ActionLogType =
  | "income_added"
  | "bank_debit_recorded"
  | "expense_added"
  | "expense_updated"
  | "expense_refunded"
  | "expense_refund_undone"
  | "income_recovered"
  | "income_recovery_undone"
  | "expense_deleted"
  | "savings_added"
  | "savings_deleted"
  | "self_tax_paid"
  | "self_tax_deleted"
  | "self_tax_cleared"
  | "cycle_started"
  | "cycle_ended"
  | "cycle_window_reset"
  | "balance_retargeted"
  | "budget_changed"
  | "end_date_changed"
  | "payday_keep_changed"
  | "settings_changed"
  | "tracking_toggled"
  | "loan_added"
  | "loan_paid"
  | "loan_deleted"
  | "wish_added"
  | "wish_bought"
  | "wish_deleted"
  | "data_cleared"
  | "cron_ran"
  | "cron_skipped"
  | "cron_failed"
  | "fx_refresh_succeeded"
  | "fx_refresh_failed"
  | "api_sms"
  | "api_sms_skipped"
  | "api_sms_duplicate"
  | "api_sms_failed"
  | "balance_refresh";

export type ActionLogAmounts = {
  amount?: number;
  balance?: number;
  spent?: number;
  saved?: number;
  selfTax?: number;
  spendable?: number;
  dailyLimit?: number;
  remaining?: number;
  keep?: number;
  accrued?: number;
};

export type ActionLogMeta = Record<string, string | number | boolean | null>;

export type ActionLogEntry = {
  id: string;
  at: string;
  type: ActionLogType;
  source: ActionLogSource;
  cycleId: string | null;
  title: string;
  detail?: string;
  amounts?: ActionLogAmounts;
  meta?: ActionLogMeta;
};

export type ActionLogDoc = {
  version: 1;
  updatedAt: string;
  entries: ActionLogEntry[];
};

export type DiffLogContext = {
  source: ActionLogSource;
  at?: string;
};

const LOG_TYPES = new Set<ActionLogType>([
  "income_added",
  "bank_debit_recorded",
  "expense_added",
  "expense_updated",
  "expense_refunded",
  "expense_refund_undone",
  "income_recovered",
  "income_recovery_undone",
  "expense_deleted",
  "savings_added",
  "savings_deleted",
  "self_tax_paid",
  "self_tax_deleted",
  "self_tax_cleared",
  "cycle_started",
  "cycle_ended",
  "cycle_window_reset",
  "balance_retargeted",
  "budget_changed",
  "end_date_changed",
  "payday_keep_changed",
  "settings_changed",
  "tracking_toggled",
  "loan_added",
  "loan_paid",
  "loan_deleted",
  "wish_added",
  "wish_bought",
  "wish_deleted",
  "data_cleared",
  "cron_ran",
  "cron_skipped",
  "cron_failed",
  "fx_refresh_succeeded",
  "fx_refresh_failed",
  "api_sms",
  "api_sms_skipped",
  "api_sms_duplicate",
  "api_sms_failed",
  "balance_refresh",
]);

const LOG_SOURCES = new Set<ActionLogSource>([
  "ui",
  "sms",
  "cron",
  "api",
  "system",
]);

function sum(values: number[]): number {
  return values.reduce((total, n) => total + n, 0);
}

function formatDay(iso: string): string {
  const raw = iso.length === 10 ? `${iso}T12:00:00` : iso;
  const d = parseISO(raw);
  if (Number.isNaN(d.getTime())) return iso;
  return format(d, "yyyy.MM.dd");
}

function periodLabel(from?: string, end?: string, fallback?: string): string {
  if (from && end) return `${formatDay(from)} – ${formatDay(end)}`;
  if (end) return `Өрнөөр ${formatDay(end)}`;
  if (from) return `Бичлэгээс ${formatDay(from)}`;
  return fallback ? formatDay(fallback) : "Мөчлөг";
}

export function liveCycleId(data: AppData | null | undefined): string | null {
  if (!data) return null;
  return latestRevenue(data.revenue)?.id ?? null;
}

function expenseSig(expense: Expense): string {
  return [
    Math.round(expense.amount),
    expense.category,
    expense.note,
    expense.date,
    expense.kind ?? "",
    expense.smsKey ?? "",
    expense.bet ? JSON.stringify(expense.bet) : "",
    expense.refundedAt ?? "",
    expense.refundAmount ?? "",
    expense.refundReceivedOn ?? "",
    expense.refundUpdatedAt ?? "",
    ...(usesDifferentSource(expense) ? ["different-source"] : []),
  ].join("|");
}

function isEmptyAppData(data: AppData): boolean {
  return (
    data.expenses.length === 0 &&
    (data.archives?.length ?? 0) === 0 &&
    (data.revenue.entries?.length ?? 0) === 0 &&
    (data.loans?.length ?? 0) === 0 &&
    (data.wishes?.length ?? 0) === 0 &&
    (data.selfTax?.accrued ?? 0) <= 0
  );
}

function consumeAmount(expense: Expense): number {
  if (expense.bet && expense.bet.status !== "lost") return 0;
  if (isRecoveryIncome(expense)) return -expense.amount;
  if (isRefundedExpense(expense) || isSavingsExpense(expense) || isSelfTaxExpense(expense) || isLoanPaymentExpense(expense)) return 0;
  return Math.round(expense.amount);
}

function archiveAmounts(archive: CycleArchive): {
  spent: number;
  saved: number;
  selfTax: number;
  salary: number;
  expenseCount: number;
} {
  const spent = sum(
    archive.expenses.map(consumeAmount),
  );
  const saved = sum(
    archive.expenses.filter(isSavingsExpense).map((e) => Math.round(e.amount)),
  );
  const selfTax = sum(
    archive.expenses.filter(isSelfTaxExpense).map((e) => Math.round(e.amount)),
  );
  const salary = sum(
    (archive.revenue.entries ?? []).map((e) => Math.round(e.amount)),
  );
  const expenseCount = archive.expenses.filter(
    (e) => (!e.bet || e.bet.status === 'lost') && !isRecoveryIncome(e) && !isRefundedExpense(e) && !isSavingsExpense(e) && !isSelfTaxExpense(e) && !isLoanPaymentExpense(e),
  ).length;
  return { spent, saved, selfTax, salary, expenseCount };
}

function loanSig(loan: Loan): string {
  return [loan.amount, loan.dueDate, loan.note, loan.reminderDays ?? "", loan.paidAt ?? ""].join(
    "|",
  );
}

function wishSig(wish: Wish): string {
  return [wish.name, Math.round(wish.amount), wish.boughtAt ?? "", Boolean(wish.priority)].join("|");
}

function compactAmounts(
  amounts: ActionLogAmounts | undefined,
): ActionLogAmounts | undefined {
  if (!amounts) return undefined;
  const next: ActionLogAmounts = {};
  for (const [key, value] of Object.entries(amounts) as [
    keyof ActionLogAmounts,
    number | undefined,
  ][]) {
    if (typeof value === "number" && Number.isFinite(value) && (value !== 0 || key === "spent")) {
      next[key] = Math.round(value);
    }
  }
  return Object.keys(next).length ? next : undefined;
}

function entry(partial: ActionLogEntry): ActionLogEntry {
  return {
    ...partial,
    amounts: compactAmounts(partial.amounts),
    detail: partial.detail?.trim() || undefined,
    meta: partial.meta && Object.keys(partial.meta).length ? partial.meta : undefined,
  };
}

export function expenseLogKind(
  expense: Pick<Expense, "kind" | "category">,
): "savings" | "self_tax" | "loan" | "spend" {
  if (isSavingsExpense(expense)) return "savings";
  if (isSelfTaxExpense(expense)) return "self_tax";
  if (isLoanPaymentExpense(expense)) return "loan";
  return "spend";
}

function describeExpense(expense: Expense): string {
  const note = expense.note.trim();
  if (note) return note;
  if (isSavingsExpense(expense)) return "Хадгаламжийн шилжүүлэлт";
  if (isSelfTaxExpense(expense)) return "Өөрийн хуримтлал";
  return expense.category;
}

function addedExpenseLog(
  expense: Expense,
  ctx: { at: string; source: ActionLogSource; cycleId: string | null },
): ActionLogEntry {
  const kind = expenseLogKind(expense);
  if (isRecoveryIncome(expense)) return entry({
    id: `income-recovery:${expense.id}:on:${expense.recoveredAt}`, at: ctx.at,
    type: "income_recovered", source: ctx.source, cycleId: ctx.cycleId,
    title: "Засах тэмдэглэгдсэн орлого", detail: describeExpense(expense),
    amounts: { amount: expense.amount, spent: -expense.amount },
    meta: { expenseId: expense.id, smsKey: expense.smsKey ?? "", date: expense.date },
  });
  if (kind === "loan") return entry({
    id: `loan-payment:${expense.id}`, at: ctx.at, type: "loan_paid", source: ctx.source,
    cycleId: ctx.cycleId, title: "Зээлийн төлбөрийг бүртгэсэн", detail: describeExpense(expense),
    amounts: { amount: expense.amount }, meta: { expenseId: expense.id, date: expense.date },
  });
  if (kind === "savings") {
    return entry({
      id: `savings-added:${expense.id}`,
      at: ctx.at,
      type: "savings_added",
      source: ctx.source,
      cycleId: ctx.cycleId,
      title: "Хадгаламжийн шилжүүлэлт",
      detail: describeExpense(expense),
      amounts: { amount: expense.amount, saved: expense.amount },
      meta: { expenseId: expense.id, date: expense.date },
    });
  }
  if (kind === "self_tax") {
    return entry({
      id: `self-tax-paid:${expense.id}`,
      at: ctx.at,
      type: "self_tax_paid",
      source: ctx.source,
      cycleId: ctx.cycleId,
      title: "Өөрөө төлсөн татвар",
      detail: describeExpense(expense),
      amounts: { amount: expense.amount, selfTax: expense.amount },
      meta: { expenseId: expense.id, date: expense.date },
    });
  }
  return entry({
    id: `expense-added:${expense.id}`,
    at: ctx.at,
    type: "expense_added",
    source: ctx.source,
    cycleId: ctx.cycleId,
    title: "Зарлага нэмэгдлээ",
    detail: describeExpense(expense),
    amounts: {
      amount: expense.amount,
      spent: consumeAmount(expense),
    },
    meta: {
      expenseId: expense.id,
      category: expense.category,
      date: expense.date,
    },
  });
}

function deletedExpenseLog(
  expense: Expense,
  ctx: { at: string; source: ActionLogSource; cycleId: string | null },
): ActionLogEntry {
  const kind = expenseLogKind(expense);
  if (isRecoveryIncome(expense)) return entry({
    id: `income-recovery:${expense.id}:off:${expense.recoveredAt}`, at: ctx.at,
    type: "income_recovery_undone", source: ctx.source, cycleId: ctx.cycleId,
    title: "Орлогын нөхөн сэргээлт хүчингүй болсон", detail: describeExpense(expense),
    amounts: { amount: expense.amount, spent: expense.amount },
    meta: { expenseId: expense.id, smsKey: expense.smsKey ?? "", date: expense.date },
  });
  if (kind === "loan") return entry({
    id: `loan-payment-deleted:${expense.id}`, at: ctx.at, type: "loan_deleted", source: ctx.source,
    cycleId: ctx.cycleId, title: "Зээлийн төлбөрийг устгасан", detail: describeExpense(expense),
    amounts: { amount: expense.amount }, meta: { expenseId: expense.id, date: expense.date },
  });
  if (kind === "savings") {
    return entry({
      id: `savings-deleted:${expense.id}`,
      at: ctx.at,
      type: "savings_deleted",
      source: ctx.source,
      cycleId: ctx.cycleId,
      title: "Санхүүжилтийн шилжүүлэлтийг устгасан",
      detail: describeExpense(expense),
      amounts: { amount: expense.amount, saved: expense.amount },
      meta: { expenseId: expense.id, date: expense.date },
    });
  }
  if (kind === "self_tax") {
    return entry({
      id: `self-tax-deleted:${expense.id}`,
      at: ctx.at,
      type: "self_tax_deleted",
      source: ctx.source,
      cycleId: ctx.cycleId,
      title: "Өөрөө татварыг устгасан",
      detail: describeExpense(expense),
      amounts: { amount: expense.amount, selfTax: expense.amount },
      meta: { expenseId: expense.id, date: expense.date },
    });
  }
  return entry({
    id: `expense-deleted:${expense.id}`,
    at: ctx.at,
    type: "expense_deleted",
    source: ctx.source,
    cycleId: ctx.cycleId,
    title: "Зарлага устлаа",
    detail: describeExpense(expense),
    amounts: { amount: expense.amount, spent: consumeAmount(expense) },
    meta: {
      expenseId: expense.id,
      category: expense.category,
      date: expense.date,
    },
  });
}

/**
 * Turn an AppData mutation into append-only log rows.
 * Cycle close moves live expenses into archives — those are not deletes.
 */
export function diffActionLogs(
  prev: AppData,
  next: AppData,
  ctx: DiffLogContext,
): ActionLogEntry[] {
  if (prev === next) return [];
  const at = ctx.at ?? next.updatedAt ?? new Date().toISOString();
  const source = ctx.source;
  const nextCycleId = liveCycleId(next);
  const prevCycleId = liveCycleId(prev);
  const logs: ActionLogEntry[] = [];

  if (!isEmptyAppData(prev) && isEmptyAppData(next)) {
    return [
      entry({
        id: `data-cleared:${at}`,
        at,
        type: "data_cleared",
        source,
        cycleId: null,
        title: "Зардлын өгөгдлийг цэвэрлэв",
        detail: "Үйл ажиллагааны журмыг хадгалсан",
      }),
    ];
  }

  const prevArchiveIds = new Set((prev.archives ?? []).map((a) => a.id));
  const newArchives = (next.archives ?? []).filter(
    (archive) => !prevArchiveIds.has(archive.id),
  );
  const archivedExpenseIds = new Set<string>();
  for (const archive of newArchives) {
    for (const expense of archive.expenses) archivedExpenseIds.add(expense.id);
    const amounts = archiveAmounts(archive);
    const oldCycleId = latestRevenue(archive.revenue)?.id ?? archive.id;
    logs.push(
      entry({
        id: `cycle-ended:${archive.id}`,
        at,
        type: "cycle_ended",
        source,
        cycleId: oldCycleId,
        title: "Дугуй дууссан",
        detail: archivePeriodLabel(archive),
        amounts: {
          spent: amounts.spent,
          saved: amounts.saved,
          selfTax: amounts.selfTax,
          balance: amounts.salary,
        },
        meta: {
          archiveId: archive.id,
          label: archivePeriodLabel(archive),
          expenseCount: amounts.expenseCount,
        },
      }),
    );
  }

  const cycleStarted = Boolean(nextCycleId && nextCycleId !== prevCycleId);
  if (cycleStarted && nextCycleId) {
    const rev = latestRevenue(next.revenue)!;
    const lastDay = next.revenue.endDate && resolveEndDate(next.revenue);
    const savings = savingsReserve(rev.amount, next.revenue);
    const selfTax = next.revenue.selfTaxDeducted ?? 0;
    logs.push(
      entry({
        id: `cycle-started:${nextCycleId}`,
        at,
        type: "cycle_started",
        source,
        cycleId: nextCycleId,
        title: "Дугуй эхэллээ",
        detail: periodLabel(
          next.revenue.spendFrom ?? rev.receivedOn,
          lastDay ? format(lastDay, "yyyy-MM-dd") : undefined,
          rev.receivedOn,
        ),
        amounts: {
          balance: rev.amount,
          saved: savings,
          selfTax,
          spendable: spendableAmount(rev.amount, next.revenue),
          dailyLimit: next.budget.dailyLimit,
          keep: paydayKeep(next.revenue),
        },
        meta: {
          revenueId: rev.id,
          receivedOn: rev.receivedOn,
          endDate: next.revenue.endDate ?? null,
          saveThisMonth: Boolean(next.revenue.saveThisMonth),
        },
      }),
    );
  }

  const prevExpenses = new Map(prev.expenses.map((e) => [e.id, e]));
  const nextExpenses = new Map(next.expenses.map((e) => [e.id, e]));
  const cycleCtx = { at, source, cycleId: nextCycleId };

  const previousBankIds = new Set((prev.bankTransactions ?? []).map(row => row.id));
  const previousIncomeFlags = new Map((prev.incomeBetFlags ?? []).map((flag) => [flag.id, flag]));
  for (const flag of next.incomeBetFlags ?? []) {
    if (Boolean(previousIncomeFlags.get(flag.id)?.flagged) === flag.flagged) continue;
    const receipt = next.bankTransactions?.find((row) => row.id === flag.id && row.direction === 'income');
    if (!receipt) continue;
    logs.push(entry({
      id: `income-bet-label:${flag.id}:${flag.flagged}:${flag.updatedAt}`,
      at: flag.updatedAt, source, cycleId: nextCycleId, type: 'expense_updated',
      title: flag.flagged ? 'Тоглоом гэж тэмдэглэгдсэн орлого' : 'Тоглоомын орлогын далбааг хассан',
      detail: `${receipt.note || 'Орлого'} · Зөвхөн тэмдэглэгээ`,
      amounts: {}, meta: { smsKey: receipt.id, date: receipt.date, direction: receipt.direction },
    }));
  }
  const expenseSmsKeys = new Set(next.expenses.map(row => row.smsKey));
  const priorLinks = new Map(prev.bankRefundLinks?.map(link => [link.id, link]));
  const currentLinks = new Map(next.bankRefundLinks?.map(link => [link.id, link]));
  // Live purchases already generate a spending delta below. Receipt-only pairs
  // and closed cycles still need an audit entry, with no live cash adjustment.
  for (const id of new Set([...priorLinks.keys(), ...currentLinks.keys()])) {
    const prior = priorLinks.get(id);
    const current = currentLinks.get(id);
    if (prior?.linkedAt === current?.linkedAt || expenseSmsKeys.has(id)) continue;
    const link = current ?? prior!;
    const receipt = next.bankTransactions?.find(row => row.id === id);
    if (!receipt) continue;
    const archive = next.archives.find(item => item.expenses.some(row => row.smsKey === id));
    logs.push(entry({
      id: `bank-refund:${id}:${current ? 'on' : 'off'}:${link.linkedAt}`,
      at, source, cycleId: archive ? latestRevenue(archive.revenue)?.id ?? archive.id : nextCycleId,
      type: current ? 'expense_refunded' : 'expense_refund_undone',
      title: current ? 'Банкны буцаалтыг холбосон' : 'Буцаалтын холбоосыг салгасан',
      detail: receipt.note, amounts: { amount: receipt.amount },
      meta: { smsKey: id, creditId: link.creditId, date: receipt.date },
    }));
  }
  for (const transaction of next.bankTransactions ?? []) {
    if (previousBankIds.has(transaction.id)) continue;
    // Regular debit receipts already have the expense action below.
    if (transaction.direction === 'expense' && expenseSmsKeys.has(transaction.id)) continue;
    logs.push(entry({ id: `bank-transaction:${transaction.id}`, at: transaction.recordedAt,
      type: transaction.direction === 'income' ? 'income_added' : 'bank_debit_recorded',
      source, cycleId: nextCycleId,
      title: transaction.direction === 'income' ? 'Төлөвсөн орлого' : 'Банкны дебет бүртгэгдсэн',
      detail: transaction.note, amounts: { amount: transaction.amount, balance: transaction.balance },
      meta: { smsKey: transaction.id, date: transaction.date, direction: transaction.direction },
    }));
  }

  for (const expense of next.expenses) {
    if (!prevExpenses.has(expense.id)) {
      logs.push(
        addedExpenseLog(
          expense,
          cycleCtx,
        ),
      );
    }
  }

  for (const expense of prev.expenses) {
    if (nextExpenses.has(expense.id)) continue;
    if (archivedExpenseIds.has(expense.id)) continue;
    logs.push(deletedExpenseLog(expense, { at, source, cycleId: prevCycleId }));
  }

  for (const expense of next.expenses) {
    const before = prevExpenses.get(expense.id);
    if (!before || expenseSig(before) === expenseSig(expense)) continue;
    const kind = expenseLogKind(expense);
    const refundChanged = isRefundedExpense(before) !== isRefundedExpense(expense);
    const refundAmountChanged = before.refundAmount !== expense.refundAmount;
    const refundDelta = (expense.refundAmount ?? 0) - (before.refundAmount ?? 0);
    const refundCredit = usesDifferentSource(expense) ? 0 : refundDelta;
    const sourceChanged = usesDifferentSource(before) !== usesDifferentSource(expense);
    const refunded = isRefundedExpense(expense);
    const bankRefund = expense.smsKey && (currentLinks.get(expense.smsKey) ?? priorLinks.get(expense.smsKey));
    logs.push(
      entry({
        id: refundChanged
          ? `expense-refund:${expense.id}:${refunded ? 'on' : 'off'}:${expense.refundedAt ?? before.refundedAt}`
          : sourceChanged ? `expense-source:${expense.id}:${next.updatedAt ?? at}` : `expense-updated:${expense.id}:${expenseSig(expense)}`,
        at,
        type: refundChanged
          ? refunded ? "expense_refunded" : "expense_refund_undone"
          : "expense_updated",
        source,
        cycleId: nextCycleId,
        title:
          refundChanged && bankRefund
            ? refunded ? "Банкны буцаалтыг холбосон" : "Буцаалтын холбоосыг салгасан"
            : refundChanged
            ? refunded ? "Зардлыг буцаасан" : "Зардлын буцалтгүй төлбөр"
            : refundAmountChanged ? "Буцаан төлбөрийн хэмжээ шинэчилсэн"
            : sourceChanged ? usesDifferentSource(expense) ? "Өөр эх үүсвэрээс төлсөн" : "Данснаас төлсөн"
            : kind === "savings"
            ? "Хадгаламжийн шилжүүлэлтийг шинэчилсэн"
            : kind === "self_tax"
              ? "Хувийн татвар шинэчилсэн"
              : "Зардлыг шинэчилсэн",
        detail: `${describeExpense(expense)}${expense.bet ? ` · Тоглоом ${expense.bet.status} · магадлал ${expense.bet.odds}` : ""}${refundCredit ? ` · ${refundCredit > 0 ? 'Нэмэгдсэн' : 'Ачигдсан'} ${formatMoney(Math.abs(refundCredit), next.settings.currency)} ${refundCredit > 0 ? 'to' : 'from'} balance` : ''}`,
        amounts: { amount: refundAmountChanged ? Math.abs(refundDelta) : expense.amount,
          spent: consumeAmount(expense) - consumeAmount(before) },
        meta: {
          expenseId: expense.id,
          category: expense.category,
          date: expense.date,
          ...(bankRefund ? { creditId: bankRefund.creditId } : {}),
          ...(refundAmountChanged ? { refundAmount: expense.refundAmount ?? 0, previousRefundAmount: before.refundAmount ?? 0, balanceChange: refundCredit } : {}),
        },
      }),
    );
  }

  const windowReset =
    !cycleStarted &&
    (prev.revenue.absorbedSpend !== next.revenue.absorbedSpend ||
      prev.revenue.countSpendAfter !== next.revenue.countSpendAfter);
  if (windowReset) {
    logs.push(
      entry({
        id: `cycle-window-reset:${next.revenue.countSpendAfter ?? at}`,
        at,
        type: "cycle_window_reset",
        source,
        cycleId: nextCycleId,
        title: prev.revenue.countSpendAfter && !next.revenue.countSpendAfter
          ? "Бүрэн цикл сэргээгдэв"
          : "Цонхны засварчилгааг зарцуулах",
        detail: next.revenue.spendFrom
          ? `Хэрэглэхээс ${formatDay(next.revenue.spendFrom)}`
          : undefined,
        amounts: {
          keep: paydayKeep(next.revenue),
          dailyLimit: next.budget.dailyLimit,
          spent: next.revenue.absorbedSpend,
        },
      }),
    );
  }

  const prevEntry = latestRevenue(prev.revenue);
  const nextEntry = latestRevenue(next.revenue);
  const retargeted =
    !cycleStarted &&
    !windowReset &&
    prevEntry &&
    nextEntry &&
    prevEntry.id === nextEntry.id &&
    Math.round(prevEntry.amount) !== Math.round(nextEntry.amount);
  if (retargeted && nextEntry) {
    logs.push(
      entry({
        id: `balance-retargeted:${nextEntry.id}:${Math.round(nextEntry.amount)}`,
        at,
        type: "balance_retargeted",
        source,
        cycleId: nextCycleId,
        title: "Банктай нийцсэн үлдэгдэл",
        amounts: {
          balance: nextEntry.amount,
          dailyLimit: next.budget.dailyLimit,
        },
      }),
    );
  }

  if (
    !cycleStarted &&
    !windowReset &&
    !retargeted &&
    prev.budget.dailyLimit !== next.budget.dailyLimit
  ) {
    logs.push(
      entry({
        id: `budget-changed:${at}:${next.budget.dailyLimit}`,
        at,
        type: "budget_changed",
        source,
        cycleId: nextCycleId,
        title: "Өдрийн хязгаар өөрчлөгдсөн",
        amounts: { dailyLimit: next.budget.dailyLimit, amount: next.budget.dailyLimit },
      }),
    );
  }

  if (!cycleStarted && (prev.revenue.endDate ?? "") !== (next.revenue.endDate ?? "")) {
    logs.push(
      entry({
        id: `end-date-changed:${next.revenue.endDate ?? "none"}:${at}`,
        at,
        type: "end_date_changed",
        source,
        cycleId: nextCycleId,
        title: "Эцсийн өдөр өөрчлөгдсөн",
        detail: next.revenue.endDate
          ? formatDay(next.revenue.endDate)
          : "Цэвэрлэгдсэн",
        meta: { endDate: next.revenue.endDate ?? null },
      }),
    );
  }

  if (
    !cycleStarted &&
    !windowReset &&
    paydayKeep(prev.revenue) !== paydayKeep(next.revenue)
  ) {
    logs.push(
      entry({
        id: `payday-keep-changed:${paydayKeep(next.revenue)}:${at}`,
        at,
        type: "payday_keep_changed",
        source,
        cycleId: nextCycleId,
        title: "Төлбөрийн өдөр өөрчлөгдөж байна",
        amounts: { keep: paydayKeep(next.revenue) },
      }),
    );
  }

  const prevTracking = prev.settings.trackingEnabled !== false;
  const nextTracking = next.settings.trackingEnabled !== false;
  if (prevTracking !== nextTracking) {
    logs.push(
      entry({
        id: `tracking-toggled:${nextTracking}:${at}`,
        at,
        type: "tracking_toggled",
        source,
        cycleId: nextCycleId,
        title: nextTracking ? "Засах систем идэвхтэй" : "Хяналт зогсоогдсон",
        meta: { trackingEnabled: nextTracking },
      }),
    );
  } else if (
    prev.settings.currency !== next.settings.currency ||
    (prev.settings.smsSender ?? "") !== (next.settings.smsSender ?? "") ||
    JSON.stringify(prev.settings.categories ?? []) !== JSON.stringify(next.settings.categories ?? [])
  ) {
    logs.push(
      entry({
        id: `settings-changed:${at}`,
        at,
        type: "settings_changed",
        source,
        cycleId: nextCycleId,
        title: "Тохиргоо өөрчлөгдсөн",
        detail: [
          prev.settings.currency !== next.settings.currency
            ? `Валют ${next.settings.currency}`
            : null,
          (prev.settings.smsSender ?? "") !== (next.settings.smsSender ?? "")
            ? `SMS sender ${next.settings.smsSender || "cleared"}`
            : null,
          JSON.stringify(prev.settings.categories ?? []) !== JSON.stringify(next.settings.categories ?? [])
            ? 'Зардлын ангиллууд болон SMS-ийн тэмдэглэлүүдийг шинэчлэн оруулсан'
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      }),
    );
  }

  const prevLoans = new Map((prev.loans ?? []).map((l) => [l.id, l]));
  const nextLoans = new Map((next.loans ?? []).map((l) => [l.id, l]));
  for (const loan of next.loans ?? []) {
    if (!prevLoans.has(loan.id)) {
      logs.push(
        entry({
          id: `loan-added:${loan.id}`,
          at,
          type: "loan_added",
          source,
          cycleId: nextCycleId,
          title: "Зээл нэмсэн",
          detail: loan.note.trim() || `Төлөх хугацаа ${formatDay(loan.dueDate)}`,
          amounts: { amount: loan.amount },
          meta: { loanId: loan.id, dueDate: loan.dueDate },
        }),
      );
      continue;
    }
    const before = prevLoans.get(loan.id)!;
    const beforePaymentIds = new Set((before.payments ?? []).map(payment => payment.id));
    for (const payment of loan.payments ?? []) {
      if (beforePaymentIds.has(payment.id)) continue;
      logs.push(entry({
        id: `loan-installment:${payment.id}`,
        at, source, cycleId: nextCycleId, type: "loan_paid",
        title: "Зээлийн төлөлт бүртгэсэн",
        detail: loan.note.trim() || undefined,
        amounts: { amount: payment.amount },
        meta: { loanId: loan.id, date: payment.date, ...(payment.expenseId ? { expenseId: payment.expenseId } : {}) },
      }));
    }
    if (!isLoanPaid(before) && isLoanPaid(loan)) {
      logs.push(
        entry({
          id: `loan-paid:${loan.id}`,
          at,
          type: "loan_paid",
          source,
          cycleId: nextCycleId,
          title: "Зээлийг төлж дууссан",
          detail: loan.note.trim() || undefined,
          amounts: { amount: loan.amount },
          meta: { loanId: loan.id },
        }),
      );
    } else if (loanSig(before) !== loanSig(loan) && !isLoanPaid(loan)) {
      logs.push(
        entry({
          id: `loan-added:${loan.id}:update:${loanSig(loan)}`,
          at,
          type: "loan_added",
          source,
          cycleId: nextCycleId,
          title: "Зээлийн мэдээлэл шинэчлэгдсэн",
          detail: loan.note.trim() || undefined,
          amounts: { amount: loan.amount },
          meta: { loanId: loan.id, dueDate: loan.dueDate },
        }),
      );
    }
  }
  for (const loan of prev.loans ?? []) {
    if (!nextLoans.has(loan.id) && !newArchives.some((a) =>
      (a.loans ?? []).some((row) => row.id === loan.id),
    )) {
      logs.push(
        entry({
          id: `loan-deleted:${loan.id}`,
          at,
          type: "loan_deleted",
          source,
          cycleId: nextCycleId,
          title: "Зээл устгасан",
          detail: loan.note.trim() || undefined,
          amounts: { amount: loan.amount },
          meta: { loanId: loan.id },
        }),
      );
    }
  }

  const prevWishes = new Map((prev.wishes ?? []).map((w) => [w.id, w]));
  const nextWishes = new Map((next.wishes ?? []).map((w) => [w.id, w]));
  for (const wish of next.wishes ?? []) {
    if (!prevWishes.has(wish.id)) {
      logs.push(
        entry({
          id: `wish-added:${wish.id}`,
          at,
          type: "wish_added",
          source,
          cycleId: nextCycleId,
          title: "Нэмэлтлэхийн тулд хадгалах",
          detail: wish.name,
          amounts: { amount: wish.amount },
          meta: { wishId: wish.id },
        }),
      );
      continue;
    }
    const before = prevWishes.get(wish.id)!;
    if (!before.boughtAt && wish.boughtAt) {
      logs.push(
        entry({
          id: `wish-bought:${wish.id}`,
          at,
          type: "wish_bought",
          source,
          cycleId: nextCycleId,
          title: "Санах - тэмдэглэгдсэн худалдан авалт",
          detail: wish.name,
          amounts: { amount: wish.amount },
          meta: { wishId: wish.id },
        }),
      );
    } else if (wishSig(before) !== wishSig(wish) && !wish.boughtAt) {
      const priorityChanged = Boolean(before.priority) !== Boolean(wish.priority);
      logs.push(
        entry({
          id: `wish-added:${wish.id}:update:${wishSig(wish)}:${at}`,
          at,
          type: "wish_added",
          source,
          cycleId: nextCycleId,
          title: priorityChanged
            ? wish.priority ? "Авах жагсаалтын тэргүүлэх байр суурь идэвхтэй" : "Авах жагсаалтын тэргүүн зэргийг арилгав"
            : "Шинэчлэлийг хадгалах",
          detail: wish.name,
          amounts: { amount: wish.amount },
          meta: { wishId: wish.id, priority: Boolean(wish.priority) },
        }),
      );
    }
  }
  for (const wish of prev.wishes ?? []) {
    if (!nextWishes.has(wish.id)) {
      logs.push(
        entry({
          id: `wish-deleted:${wish.id}`,
          at,
          type: "wish_deleted",
          source,
          cycleId: nextCycleId,
          title: "Засахын тулд хадгалах",
          detail: wish.name,
          amounts: { amount: wish.amount },
          meta: { wishId: wish.id },
        }),
      );
    }
  }

  // Outcomes may be resolved after their spending cycle has been archived.
  for (const archive of next.archives) {
    const previous = prev.archives.find((row) => row.id === archive.id);
    if (!previous) continue;
    for (const expense of archive.expenses) {
      const before = previous.expenses.find((row) => row.id === expense.id);
      if (!before || JSON.stringify(before.bet) === JSON.stringify(expense.bet)) continue;
      logs.push(entry({
        id: `bet-updated:${expense.id}:${expense.bet?.updatedAt ?? at}`,
        at, source, cycleId: archive.id, type: 'expense_updated',
        title: 'Архивчилсан бооцоо шинэчлэгдсэн',
        detail: `${describeExpense(expense)} · Тоглоом ${expense.bet?.status ?? 'removed'} · магадлал ${expense.bet?.odds ?? '—'}`,
        amounts: { amount: expense.amount, spent: consumeAmount(expense) - consumeAmount(before) },
        meta: { expenseId: expense.id, date: expense.date },
      }));
    }
  }
  return logs;
}

export function emptyActionLogDoc(now = new Date()): ActionLogDoc {
  return {
    version: 1,
    updatedAt: now.toISOString(),
    entries: [],
  };
}

function isMetaValue(value: unknown): value is string | number | boolean | null {
  return (
    value == null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function parseAmounts(raw: unknown): ActionLogAmounts | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as Record<string, unknown>;
  const amounts: ActionLogAmounts = {};
  for (const key of [
    "amount",
    "balance",
    "spent",
    "saved",
    "selfTax",
    "spendable",
    "dailyLimit",
    "remaining",
    "keep",
    "accrued",
  ] as const) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      amounts[key] = value;
    }
  }
  return Object.keys(amounts).length ? amounts : undefined;
}

function parseMeta(raw: unknown): ActionLogMeta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const meta: ActionLogMeta = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isMetaValue(value)) meta[key] = value;
  }
  return Object.keys(meta).length ? meta : undefined;
}

export function parseActionLogEntry(raw: unknown): ActionLogEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Partial<ActionLogEntry>;
  if (typeof row.id !== "string" || !row.id) return null;
  if (typeof row.at !== "string" || !row.at) return null;
  if (typeof row.type !== "string" || !LOG_TYPES.has(row.type)) return null;
  if (typeof row.source !== "string" || !LOG_SOURCES.has(row.source)) return null;
  if (typeof row.title !== "string" || !row.title) return null;
  return {
    id: row.id,
    at: row.at,
    type: row.type,
    source: row.source,
    cycleId: typeof row.cycleId === "string" && row.cycleId ? row.cycleId : null,
    title: row.title,
    detail: typeof row.detail === "string" && row.detail ? row.detail : undefined,
    amounts: parseAmounts(row.amounts),
    meta: parseMeta(row.meta),
  };
}

export function sortActionLogEntries(entries: ActionLogEntry[]): ActionLogEntry[] {
  return [...entries].sort(
    (a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id),
  );
}

export function unionActionLogDocs(
  left: ActionLogDoc | null | undefined,
  right: ActionLogDoc | null | undefined,
): ActionLogDoc {
  const byId = new Map<string, ActionLogEntry>();
  for (const row of left?.entries ?? []) byId.set(row.id, row);
  for (const row of right?.entries ?? []) {
    const existing = byId.get(row.id);
    if (!existing || row.at >= existing.at) byId.set(row.id, row);
  }
  const leftAt = left?.updatedAt ?? "";
  const rightAt = right?.updatedAt ?? "";
  return {
    version: 1,
    updatedAt: rightAt >= leftAt ? rightAt || leftAt : leftAt,
    entries: sortActionLogEntries([...byId.values()]),
  };
}

export function normalizeActionLogDoc(raw: unknown): ActionLogDoc {
  const fallback = emptyActionLogDoc(new Date(0));
  fallback.updatedAt = "";
  if (!raw || typeof raw !== "object") return fallback;
  const row = raw as Partial<ActionLogDoc> & { data?: unknown };
  const body =
    row.data && typeof row.data === "object"
      ? (row.data as Partial<ActionLogDoc>)
      : row;
  const entries = Array.isArray(body.entries)
    ? body.entries
        .map(parseActionLogEntry)
        .filter((e): e is ActionLogEntry => Boolean(e))
    : [];
  return {
    version: 1,
    updatedAt:
      typeof body.updatedAt === "string" && body.updatedAt
        ? body.updatedAt
        : "",
    entries: sortActionLogEntries(entries),
  };
}

export function mergeActionLogDoc(args: MergeArgs<ActionLogDoc>): ActionLogDoc {
  return unionActionLogDocs(
    unionActionLogDocs(args.base ?? emptyActionLogDoc(), args.local),
    args.remote,
  );
}

export type ActionLogGroup = {
  id: string;
  kind: "cycle" | "other";
  live: boolean;
  label: string;
  startedAt: string | null;
  endedAt: string | null;
  amounts: ActionLogAmounts;
  entries: ActionLogEntry[];
};

function runningAmounts(entries: ActionLogEntry[]): ActionLogAmounts {
  const started = entries.find((e) => e.type === "cycle_started");
  const ended = entries.find((e) => e.type === "cycle_ended");
  if (ended?.amounts) {
    return {
      balance: ended.amounts.balance ?? started?.amounts?.balance,
      spent: ended.amounts.spent,
      saved: ended.amounts.saved,
      selfTax: ended.amounts.selfTax,
      spendable: started?.amounts?.spendable,
      dailyLimit: started?.amounts?.dailyLimit,
      keep: started?.amounts?.keep,
    };
  }
  let spent = 0;
  let saved = 0;
  let selfTax = 0;
  for (const row of entries) {
    if (row.type === "expense_added") spent += row.amounts?.spent ?? row.amounts?.amount ?? 0;
    if (row.type === "expense_deleted") spent -= row.amounts?.spent ?? row.amounts?.amount ?? 0;
    if (row.type === "expense_updated" || row.type === "expense_refunded" || row.type === "expense_refund_undone" || row.type === "income_recovered" || row.type === "income_recovery_undone") {
      spent += row.amounts?.spent ?? 0;
    }
    if (row.type === "savings_added") saved += row.amounts?.amount ?? 0;
    if (row.type === "savings_deleted") saved -= row.amounts?.amount ?? 0;
    if (row.type === "self_tax_paid") selfTax += row.amounts?.amount ?? 0;
    if (row.type === "self_tax_deleted") selfTax -= row.amounts?.amount ?? 0;
  }
  return {
    balance: started?.amounts?.balance,
    spent: Math.max(0, spent),
    saved: Math.max(0, saved),
    selfTax: Math.max(0, selfTax),
    spendable: started?.amounts?.spendable,
    dailyLimit: started?.amounts?.dailyLimit,
    keep: started?.amounts?.keep,
  };
}

export function liveCycleLogAmounts(
  data: AppData,
  survival = survivalSnapshot(data.revenue, data.expenses, new Date(), data),
): ActionLogAmounts {
  const entry = latestRevenue(data.revenue);
  const spent = sum(data.expenses.map(consumeAmount));
  const saved = sum(
    data.expenses.filter(isSavingsExpense).map((e) => Math.round(e.amount)),
  );
  const selfTax = sum(
    data.expenses.filter(isSelfTaxExpense).map((e) => Math.round(e.amount)),
  );
  return compactAmounts({
    balance: entry?.amount,
    spent,
    saved,
    selfTax,
    spendable: entry ? spendableAmount(entry.amount, data.revenue) : undefined,
    dailyLimit: currentDailyLimit(survival, data.budget.dailyLimit, data.settings.currency),
    keep: paydayKeep(data.revenue),
  }) ?? {};
}

export function groupActionLogs(
  entries: ActionLogEntry[],
  currentCycleId: string | null,
): ActionLogGroup[] {
  const byCycle = new Map<string, ActionLogEntry[]>();
  const ungrouped: ActionLogEntry[] = [];
  for (const row of sortActionLogEntries(entries)) {
    if (row.cycleId) {
      const list = byCycle.get(row.cycleId) ?? [];
      list.push(row);
      byCycle.set(row.cycleId, list);
    } else {
      ungrouped.push(row);
    }
  }

  const groups: ActionLogGroup[] = [];
  for (const [id, rows] of byCycle) {
    const started = rows.find((e) => e.type === "cycle_started");
    const ended = rows.find((e) => e.type === "cycle_ended");
    const live = id === currentCycleId && !ended;
    const label = live
      ? "Энэ тойрог"
      : typeof ended?.meta?.label === "string"
        ? ended.meta.label
        : started?.detail || ended?.detail || "Мөчлөг";
    groups.push({
      id,
      kind: "cycle",
      live,
      label,
      startedAt: started?.at ?? rows[rows.length - 1]?.at ?? null,
      endedAt: ended?.at ?? null,
      amounts: runningAmounts(rows),
      entries: rows,
    });
  }

  groups.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    const aAt = a.startedAt ?? a.entries[0]?.at ?? "";
    const bAt = b.startedAt ?? b.entries[0]?.at ?? "";
    return bAt.localeCompare(aAt);
  });

  if (ungrouped.length) {
    groups.push({
      id: "ungrouped",
      kind: "other",
      live: false,
      label: "Бусад",
      startedAt: ungrouped[ungrouped.length - 1]?.at ?? null,
      endedAt: null,
      amounts: {},
      entries: ungrouped,
    });
  }
  return groups;
}

export function smsActionLog(input: {
  at: string;
  smsKey: string;
  cycleId: string | null;
  outcome: "ok" | "duplicate" | "skipped" | "failed";
  skipped?: string | null;
  startedCycle?: boolean;
  amount?: number | null;
  remaining?: number | null;
  detail?: string;
}): ActionLogEntry {
  const type: ActionLogType =
    input.outcome === "ok"
      ? "api_sms"
      : input.outcome === "duplicate"
        ? "api_sms_duplicate"
        : input.outcome === "failed"
          ? "api_sms_failed"
          : "api_sms_skipped";
  const title =
    input.outcome === "ok"
      ? input.startedCycle
        ? "Банк SMS цикл эхлэв"
        : "Банк SMS хүлээн авсан"
      : input.outcome === "duplicate"
        ? "Банк SMS дубликат"
        : input.outcome === "failed"
          ? "Банк SMS бүтэлгүйтсэн"
          : "Банк SMS давсан";
  const skip = input.skipped?.replace(/_/g, " ");
  return entry({
    id: `sms:${input.smsKey}:${input.outcome}${input.skipped ? `:${input.skipped}` : ""}`,
    at: input.at,
    type,
    source: "sms",
    cycleId: input.cycleId,
    title,
    detail: input.detail || skip || undefined,
    amounts: {
      amount: input.amount ?? undefined,
      remaining: input.remaining ?? undefined,
    },
    meta: {
      smsKey: input.smsKey,
      skipped: input.skipped ?? null,
      startedCycle: Boolean(input.startedCycle),
    },
  });
}

export function cronActionLog(input: {
  at: string;
  calendarDate: string;
  cycleId: string | null;
  outcome: "ok" | "skipped" | "failed";
  detail?: string;
  achievementCount?: number;
  earnedCount?: number;
  title?: string;
}): ActionLogEntry {
  const type: ActionLogType =
    input.outcome === "ok"
      ? "cron_ran"
      : input.outcome === "skipped"
        ? "cron_skipped"
        : "cron_failed";
  const title =
    input.outcome === "ok"
      ? "Өглөөний товч мэдээлэл"
      : input.outcome === "skipped"
        ? "Өглөөний товч мэдээлэл орхигджээ"
        : "Өглөөний товч мэдээлэл бүтэлгүйтлээ";
  return entry({
    id: `cron:${input.calendarDate}:${input.outcome}`,
    at: input.at,
    type,
    source: "cron",
    cycleId: input.cycleId,
    title: input.title ?? title,
    detail: input.detail,
    meta: {
      calendarDate: input.calendarDate,
      achievementCount: input.achievementCount ?? 0,
      earnedCount: input.earnedCount ?? 0,
    },
  });
}

export function fxRefreshActionLog(input: {
  at: string;
  calendarDate: string;
  outcome: "ok" | "failed";
  detail: string;
}): ActionLogEntry {
  return entry({
    id: `fx-refresh:${input.at}:${input.outcome}`,
    at: input.at,
    type:
      input.outcome === "ok" ? "fx_refresh_succeeded" : "fx_refresh_failed",
    source: "ui",
    cycleId: null,
    title:
      input.outcome === "ok"
        ? "Валютын ханш шинэчилсэн"
        : "Валютын ханшийн шинэчлэл бүтэлгүйтлээ",
    detail: input.detail,
    meta: { calendarDate: input.calendarDate },
  });
}

export function balanceRefreshLog(input: {
  at: string;
  cycleId: string | null;
  sender?: string;
  ok: boolean;
  error?: string;
}): ActionLogEntry {
  return entry({
    id: `balance-refresh:${input.at}`,
    at: input.at,
    type: "balance_refresh",
    source: "ui",
    cycleId: input.cycleId,
    title: input.ok ? "Саналыг шинэчлэх хүсэлт" : "Үлдэгдлийг шинэчилж чадсангүй",
    detail: input.ok
      ? input.sender
        ? `илгээгч ${input.sender}`
        : undefined
      : input.error,
    meta: { sender: input.sender ?? null, ok: input.ok },
  });
}

/** Compact log payload for GET /api/kotlin. Meta is omitted. */
export function serializeActionLogForMobile(
  doc: ActionLogDoc,
  spend: AppData,
) {
  return {
    updatedAt: doc.updatedAt,
    currentCycleId: liveCycleId(spend),
    entries: doc.entries.map((row) => ({
      id: row.id,
      at: row.at,
      type: row.type,
      source: row.source,
      cycleId: row.cycleId,
      title: row.title,
      detail: row.detail,
      amounts: row.amounts,
    })),
  };
}
