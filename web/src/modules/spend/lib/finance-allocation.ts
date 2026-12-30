import { isSavingsAmount, isSavingsDate, savingsMoney } from "@/modules/savings/lib/goals";
import { ProtocolError } from "@/lib/storage-protocol";
import { isLoanPaymentExpense, isRecoveryIncome, isSavingsExpense, isSelfTaxExpense, usesDifferentSource, type AppData, type Expense, type Loan } from "../types";
import { loanPaidAmount, loanRemaining } from "./loans";

type ExpenseReference = Pick<Expense, "id" | "amount" | "date">;
type MoneyEntry = Pick<ExpenseReference, "amount" | "date">;
type LoanFields = Pick<Loan, "note" | "amount" | "dueDate" | "reminderDays">;
type Base = { operationId: string };
export type FinanceChange = Base & (
  | { action: "save-loan"; targetId?: string; expected?: string; loan: LoanFields }
  | { action: "delete-loan"; targetId: string; expected: string }
  | { action: "pay-loan"; targetId: string; expense?: ExpenseReference; payment?: MoneyEntry }
  | { action: "settle-loan"; targetId: string; expected: string; expectedRemaining: number; expense: ExpenseReference; payment?: never }
  | { action: "deposit-expense"; targetId: string; expense: ExpenseReference }
  | { action: "suggest-loans" }
);
export type DepositExpense = Extract<FinanceChange, { action: "deposit-expense" }>;
export type LoanChange = Exclude<FinanceChange, { action: "deposit-expense" | "suggest-loans" }>;

const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 240;
const validMoney = (amount: unknown): amount is number => isSavingsAmount(amount) && amount > 0 && savingsMoney(amount) === amount;

export function parseFinanceChange(raw: unknown): FinanceChange {
  const input = raw as {
    action?: string; operationId?: string; targetId?: string; expected?: string; expectedRemaining?: number;
    loan?: LoanFields; expense?: ExpenseReference; payment?: MoneyEntry;
  } | null;
  const invalid = () => new ProtocolError(400, "Дүн, огноо болон сонгосон бүртгэлээ шалгана уу.");
  if (!input || typeof input.operationId !== "string" || !/^[\w-]{16,90}$/.test(input.operationId)) throw invalid();
  const { action, operationId, targetId, expected, loan, expense, payment } = input;
  if (action === "suggest-loans") return { action, operationId };
  if (action === "save-loan" && loan && (!targetId || (validId(targetId) && validId(expected)))
    && typeof loan.note === "string" && loan.note.trim().length > 0 && loan.note.trim().length <= 120
    && validMoney(loan.amount) && isSavingsDate(loan.dueDate)
    && (loan.reminderDays === null || (Number.isInteger(loan.reminderDays) && loan.reminderDays! >= 0 && loan.reminderDays! <= 90))) {
    return { action, operationId, targetId: targetId || undefined, expected: expected || undefined,
      loan: { note: loan.note.trim(), amount: loan.amount, dueDate: loan.dueDate, reminderDays: loan.reminderDays } };
  }
  if (!validId(targetId)) throw invalid();
  if (action === "delete-loan" && validId(expected)) return { action, operationId, targetId, expected };
  if ((action === "deposit-expense" || action === "pay-loan" || action === "settle-loan") && expense && !payment
    && validId(expense.id) && validMoney(expense.amount) && isSavingsDate(expense.date)) {
    const ref = { id: expense.id, amount: expense.amount, date: expense.date };
    if (action === "settle-loan") {
      if (!validId(expected) || !validMoney(input.expectedRemaining)) throw invalid();
      return { action, operationId, targetId, expected, expectedRemaining: input.expectedRemaining, expense: ref };
    }
    return { action, operationId, targetId, expense: ref };
  }
  if (action === "pay-loan" && !expense && payment && validMoney(payment.amount) && isSavingsDate(payment.date))
    return { action, operationId, targetId, payment: { amount: payment.amount, date: payment.date } };
  throw invalid();
}

export function usedSavingsReceipts(data: Pick<AppData, "pauseSavings">): Set<string> {
  return new Set(data.pauseSavings?.flatMap(hold =>
    (hold.status === "done" || hold.status === "recording") && hold.receiptId ? [hold.receiptId] : []) ?? []);
}

export function canAllocateExpense(expense: Expense, target: "loan" | "savings", usedReceipts?: ReadonlySet<string>): boolean {
  if (expense.financeAllocation || expense.bet || expense.refundedAt || isRecoveryIncome(expense)
    || isSelfTaxExpense(expense) || expense.revenueEntryId || expense.kind === "reserved" || expense.billId || expense.billOccurrenceId
    || expense.id.startsWith("pause-saving-") || (expense.smsKey && usedReceipts?.has(expense.smsKey))
    || expense.billLinkedExpense || !validMoney(expense.amount) || !isSavingsDate(expense.date)) return false;
  return target === "loan" ? !isSavingsExpense(expense) : !isLoanPaymentExpense(expense);
}

const changedExpense = () => new ProtocolError(409, "Гүйлгээ өөрчлөгдсөн эсвэл аль хэдийн хуваарилагдсан байна.");

export function findAllocationExpense(data: AppData, reference: ExpenseReference, kind: "loan" | "savings") {
  const candidates = data.expenses.filter(row => row.id === reference.id);
  const expenses = candidates.length ? candidates
    : data.archives.flatMap(archive => archive.expenses.filter(row => row.id === reference.id));
  const expense = expenses[0];
  const receipt = expense?.smsKey ? data.bankTransactions?.find(row => row.id === expense.smsKey) : undefined;
  if (expenses.length !== 1 || (receipt?.amount ?? expense.amount) !== reference.amount || expense.date !== reference.date
    || receipt?.direction === "income"
    || !canAllocateExpense(expense, kind, usedSavingsReceipts(data))) throw changedExpense();
  return expense;
}

export function replaceAllocationExpense(data: AppData, before: Expense, after: Expense): AppData {
  if (data.expenses.some(row => row === before)) {
    return { ...data, expenses: data.expenses.map(row => row === before ? after : row) };
  }
  return {
    ...data,
    archives: data.archives.map(archive => archive.expenses.includes(before)
      ? { ...archive, expenses: archive.expenses.map(row => row === before ? after : row) } : archive),
  };
}

export function allocateExpense(expense: Expense, kind: "savings" | "loan", change: Base & { targetId: string }, amount: number): Expense {
  return { ...expense, kind, amount, category: kind === "loan" ? "bills" : "savings", taxedAmount: undefined,
    financeAllocation: { kind, targetId: change.targetId, operationId: change.operationId,
      ...(!usesDifferentSource(expense) && !isSavingsExpense(expense) && !isLoanPaymentExpense(expense) ? { countedCashAmount: expense.amount } : {}),
    } };
}

export function applyLoanChange(data: AppData, change: LoanChange, at: string, today: string): AppData {
  const id = change.targetId ?? change.operationId;
  const existing = data.loans.find(loan => loan.id === id);
  const stale = () => new ProtocolError(409, "Зээл өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.");
  const update = (loan: Loan) => ({ ...data, loans: data.loans.map(row => row === existing ? loan : row) });
  if (change.action === "save-loan") {
    if (existing && Object.entries(change.loan).every(([key, value]) => existing[key as keyof Loan] === value)) return data;
    if (!change.targetId && !existing)
      return { ...data, loans: [{ ...change.loan, id, createdAt: at }, ...data.loans] };
    if (!existing || (existing.updatedAt ?? existing.createdAt) !== change.expected || loanRemaining(existing) === 0)
      throw stale();
    if (change.loan.amount <= loanPaidAmount(existing))
      throw new ProtocolError(400, "Зээлийн дүн өмнө төлсөн дүнгээс их байх ёстой.");
    return update({ ...existing, ...change.loan, updatedAt: at });
  }
  if (change.action === "delete-loan") {
    if (!existing) return data;
    if ((existing.updatedAt ?? existing.createdAt) !== change.expected || existing.paidAt || existing.payments?.length)
      throw stale();
    return { ...data, loans: data.loans.filter(loan => loan !== existing) };
  }
  const recorded = data.loans.flatMap(loan => (loan.payments ?? []).map(payment => ({ loan, payment })))
    .find(({ payment }) => payment.id === change.operationId || Boolean(change.expense && payment.expenseId === change.expense.id));
  if (recorded) {
    if (change.action === "settle-loan" && recorded.payment.id !== change.operationId) throw changedExpense();
    const source = change.expense ?? change.payment;
    if (recorded.loan.id === id && recorded.payment.amount === source?.amount && recorded.payment.date === source.date
      && recorded.payment.expenseId === change.expense?.id) return data;
    throw changedExpense();
  }
  if (!existing) throw stale();
  const expense = change.expense ? findAllocationExpense(data, change.expense, "loan") : undefined;
  const payment = change.expense ?? change.payment;
  const settle = change.action === "settle-loan";
  const remaining = loanRemaining(existing);
  if (settle && (remaining === 0 || remaining !== change.expectedRemaining ||
      (existing.updatedAt ?? existing.createdAt) !== change.expected)) throw stale();
  if (!payment || payment.date > today || (!settle && payment.amount > remaining))
    throw new ProtocolError(409, "Төлөлтийн дүн зээлийн үлдэгдлээс ихгүй, огноо нь өнөөдрөөс хойшгүй байна.");
  // Preserve historical payments and adjust only the outstanding portion in the same write as the link.
  const amount = settle ? savingsMoney(loanPaidAmount(existing) + payment.amount) : existing.amount;
  if (settle && !validMoney(amount)) throw new ProtocolError(400, "Зээлийн нийт дүн зөвшөөрөгдөх хэмжээнээс хэтэрсэн байна.");
  const next = update({ ...existing, ...(settle && { amount, updatedAt: at }), payments: [...existing.payments ?? [], {
    id: change.operationId, amount: payment.amount, date: payment.date, ...(expense ? { expenseId: expense.id } : {}),
  }], ...(settle || payment.amount === remaining ? { paidAt: at } : {}) });
  return expense ? replaceAllocationExpense(next, expense, allocateExpense(expense, "loan", change, payment.amount)) : next;
}
