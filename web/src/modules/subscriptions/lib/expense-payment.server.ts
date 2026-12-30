import {
  commitCoordinated, coordinatorEnabled, coordinatorRequest, documentsConfigured, readCoordinated,
  RevisionConflict,
} from "@/lib/coordinator-client";
import { modifyDocument } from "@/lib/db/storage";
import { matches, ProtocolError, type Receipt, type Snapshot, type Version } from "@/lib/storage-protocol";
import { canEditExpenseSource, usesDifferentSource, type Expense } from "@/modules/spend/types";
import { withExpenseSource } from "@/modules/spend/lib/apply-expense";
import { lifetimeExpenses } from "@/modules/spend/lib/archive";
import { billExpenseFields, isBillLinkableExpense } from "@/modules/spend/lib/link-expense-bill";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "@/modules/spend/lib/spend-blob";
import { subscriptionsFromPayload } from "./blob";
import { occurrenceId, paymentSchedules, recordPayment } from "./calc";
import { hourlyOccurrenceId } from "./hourly";
import { validDate, type Bill, type Payment, type SubscriptionsData } from "./types";

const billsPath = "subscriptions/data.json";
export type ExpensePaymentChange = { operationId: string; billId: string; dueDate: string; expenseId: string; amount: number; date: string; differentSource?: boolean };
type MatchRequest = {
  operationId: string;
  fingerprint: string;
  select: (bills: Bill[], expenses: Expense[]) => Promise<{ bill: Bill; expense: Expense }>;
};
type PaymentIntent = ExpensePaymentChange & { expectedBills: Version; originalCategory: string; originalKind?: Expense["kind"];
  hourlyExpense?: Payment["hourlyExpense"]; conversion?: Bill["conversion"]; originalSource?: boolean;
  linkedKind: Expense["kind"]; command?: { fingerprint: string; billName: string } };
type SpendRows = { expenses?: Expense[]; archives?: { expenses?: Expense[] }[] };

function unpack<T>(payload: unknown) {
  const raw = (payload ?? {}) as { data?: T };
  return { envelope: raw.data === undefined ? {} : raw, data: raw.data ?? raw as T };
}

async function receipt(pathname: string, operationId: string) {
  return (await coordinatorRequest<{ receipt: Receipt | null }>(
    `/receipt?pathname=${encodeURIComponent(pathname)}&operationId=${encodeURIComponent(operationId)}`,
  )).receipt;
}

async function readChange(request: Request): Promise<Partial<ExpensePaymentChange> | null> {
  const raw = await request.text();
  if (raw.length > 4096) throw new ProtocolError(413, "Bill payment details are too large.");
  try { return JSON.parse(raw); }
  catch { throw new ProtocolError(400, "Invalid bill payment."); }
}

function parseChange(change: Partial<ExpensePaymentChange> | null): ExpensePaymentChange {
  const validId = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 256;
  if (!change || typeof change.operationId !== "string" || !/^[a-zA-Z0-9_-]{16,90}$/.test(change.operationId)
    || !validId(change.billId) || !validId(change.expenseId) || !validDate(change.dueDate) || !validDate(change.date)
    || (change.differentSource !== undefined && typeof change.differentSource !== "boolean")
    || typeof change.amount !== "number" || !Number.isFinite(change.amount) || change.amount <= 0) {
    throw new ProtocolError(400, "Invalid bill payment.");
  }
  const { operationId, billId, dueDate, expenseId, amount, date } = change as ExpensePaymentChange;
  return { operationId, billId, dueDate, expenseId, amount, date, differentSource: change.differentSource };
}

function paymentIntent(snapshot: Snapshot): PaymentIntent | undefined {
  const intent = (snapshot.payload as { expenseBillPayment?: PaymentIntent } | null)?.expenseBillPayment;
  return intent?.operationId === snapshot.operationId ? intent : undefined;
}

async function linkExpense(request: ExpensePaymentChange | MatchRequest): Promise<Snapshot> {
  const { operationId } = request;
  function alreadyLinked(saved: Receipt) {
    const intent = paymentIntent(saved.snapshot);
    const same = "select" in request ? intent?.command?.fingerprint === request.fingerprint
      : intent && !intent.command && intent.billId === request.billId && intent.dueDate === request.dueDate
        && intent.expenseId === request.expenseId && intent.amount === request.amount && intent.date === request.date
        && intent.differentSource === request.differentSource;
    if (!same) {
      throw new ProtocolError(409, "This payment operation was already used.");
    }
    return saved.snapshot;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const accepted = await receipt(SPEND_BLOB_PATH, operationId);
    if (accepted) return alreadyLinked(accepted);
    try {
      const [spend, bills] = await Promise.all([readCoordinated(SPEND_BLOB_PATH), readCoordinated(billsPath)]);
      const current = subscriptionsFromPayload(bills.payload);
      const schedules = paymentSchedules(current);
      const normalized = spendDataFromDocument(spend.payload);
      const expenses = lifetimeExpenses(normalized);
      const incomeIds = new Set(normalized.bankTransactions?.filter(row => row.direction === "income").map(row => row.id));
      const eligible = (row: Expense) => normalized.settings.currency === "MNT" && isBillLinkableExpense(row)
        && (!row.smsKey || !incomeIds.has(row.smsKey));
      const { bill, expense } = "select" in request ? await request.select(schedules, expenses.filter(eligible)) : {
        bill: schedules.find(row => row.id === request.billId && row.nextDue === request.dueDate),
        expense: normalized.expenses.find(row => row.id === request.expenseId
          && row.amount === request.amount && row.date === request.date),
      };
      if (!bill || current.bills.filter(row => row.id === bill.id).length !== 1)
        throw new ProtocolError(409, "This bill changed. Select the latest bill.");
      const differentSource = "select" in request ? undefined : request.differentSource;
      if (!expense || !eligible(expense) || (differentSource !== undefined && !canEditExpenseSource(expense))) {
        throw new ProtocolError(409, "This expense changed or cannot be linked. Select another expense.");
      }
      const { id: expenseId, amount, date } = expense;
      const fields = billExpenseFields(bill, expenseId);
      if (expenses.some(row => row.billOccurrenceId === fields.billOccurrenceId) ||
          current.payments.some(payment => payment.hourlyExpense?.id === expenseId))
        throw new ProtocolError(409, "This bill already has a linked expense.");
      const occurredAt = (expense.smsKey && normalized.bankTransactions?.find(row => row.id === expense.smsKey)?.occurredAt)
        || expense.createdAt;
      if (bill.frequency === "hourly" && !Number.isFinite(Date.parse(occurredAt)))
        throw new ProtocolError(409, "Invalid expense timestamp.");

      const { envelope, data } = unpack<SpendRows>(spend.payload);
      const containers = "select" in request ? [data, ...(data.archives ?? [])] : [data];
      const rows = containers.flatMap(container => (container?.expenses ?? [])
        .filter(row => row?.id === expenseId).map(raw => ({ container, raw })));
      const [{ container, raw } = {}] = rows;
      if (rows.length !== 1 || !container || !raw || raw.createdAt !== expense.createdAt
        || (raw.smsKey || undefined) !== expense.smsKey)
        throw new ProtocolError(409, "This expense is no longer available.");
      const expenseBillPayment: PaymentIntent = { operationId, billId: bill.id, dueDate: bill.nextDue, expenseId, amount, date,
        ...(bill.frequency === "hourly" ? { hourlyExpense: { id: expenseId, occurredAt } } : {}),
        ...(bill.conversion ? { conversion: bill.conversion } : {}),
        expectedBills: { generation: bills.generation, revision: bills.revision },
        originalCategory: raw.category, originalKind: raw.kind, linkedKind: fields.kind,
        ...(differentSource !== undefined ? { differentSource, originalSource: usesDifferentSource(expense) } : {}),
        ...("select" in request ? { command: { fingerprint: request.fingerprint, billName: bill.name } } : {}) };
      const linked = { ...container, expenses: container.expenses!.map(row => row === raw
        ? { ...withExpenseSource(row, differentSource), ...fields, billLinkOperationId: operationId } : row) };
      const next = container === data ? linked : { ...data, archives: data.archives!.map(archive => archive === container ? linked : archive) };
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(spend.updatedAt) + 1)).toISOString();
      return await commitCoordinated({ pathname: SPEND_BLOB_PATH, operationId,
        expected: { generation: spend.generation, revision: spend.revision },
        deleted: false, updatedAt, source: "ui", payload: { ...envelope, updatedAt, expenseBillPayment,
          data: { ...next, updatedAt } },
      });
    } catch (error) {
      const concurrent = await receipt(SPEND_BLOB_PATH, operationId);
      if (concurrent) return alreadyLinked(concurrent);
      if (!(error instanceof RevisionConflict)) throw error;
    }
  }
  throw new ProtocolError(409, "Spend changed while saving. Refresh and try again.");
}

async function unlinkRejectedPayment(snapshot: Snapshot, intent: PaymentIntent) {
  await modifyDocument(SPEND_BLOB_PATH, row => {
    if (!row) return { value: undefined, save: null };
    const { envelope, data } = unpack<SpendRows>(row.payload);
    let changed = false;
    const occurrence = intent.hourlyExpense ? hourlyOccurrenceId(intent.billId, intent.expenseId)
      : occurrenceId(intent.billId, intent.dueDate);
    const unlink = (expense: Expense) => {
      if (expense?.id !== intent.expenseId || expense.billLinkOperationId !== intent.operationId
        || expense.billOccurrenceId !== occurrence) return expense;
      changed = true;
      const restored = { ...expense };
      delete restored.billId;
      delete restored.billOccurrenceId;
      delete restored.billLinkedExpense;
      delete restored.billLinkOperationId;
      if (restored.category === "bills") restored.category = intent.originalCategory;
      if (restored.kind === intent.linkedKind) restored.kind = intent.originalKind;
      if (intent.originalSource !== undefined && usesDifferentSource(restored) === intent.differentSource && canEditExpenseSource(restored))
        return withExpenseSource(restored, intent.originalSource);
      return restored;
    };
    const expenses = data.expenses?.map(unlink);
    const archives = data.archives?.map(archive => ({ ...archive, expenses: archive.expenses?.map(unlink) }));
    if (!changed) return { value: undefined, save: null };
    const updatedAt = new Date(Math.max(Date.parse(snapshot.updatedAt), row.updatedAt.getTime() + 1));
    return { value: undefined, save: { updatedAt, payload: { ...envelope, updatedAt: updatedAt.toISOString(),
      data: { ...data, updatedAt: updatedAt.toISOString(), expenses, archives } } } };
  }, "ui", `unlink-${intent.operationId}`);
}

/** The Spend effects job resumes this payment after a lost response or provider outage. */
export async function finishExpenseBillPayment(snapshot: Snapshot) {
  const intent = paymentIntent(snapshot);
  if (!intent) return true;
  const operationId = `bill-${intent.operationId}`;
  if (await receipt(billsPath, operationId)) return true;
  const head = await readCoordinated(billsPath);
  // Fence against the exact bill revision used to link the expense. Once it
  // advances, a late attempt can only have succeeded with the same receipt.
  if (matches(head, intent.expectedBills)) {
    const current = subscriptionsFromPayload(head.payload);
    const bill = paymentSchedules(current).find(row => row.id === intent.billId)!;
    const scheduled = { ...current, bills: current.bills.map(row => row.id === bill.id ? bill : row) };
    const next = recordPayment(scheduled, bill.id, intent.amount, intent.date, intent.dueDate,
      intent.conversion, undefined, intent.hourlyExpense);
    if (next === scheduled) {
      await unlinkRejectedPayment(snapshot, intent);
      return false;
    }
    const payment = next.payments.at(-1)!;
    const updatedBill = next.bills.find(row => row.id === bill.id)!;
    const { envelope, data } = unpack<Partial<SubscriptionsData>>(head.payload);
    const updatedAt = new Date(Math.max(Date.parse(snapshot.updatedAt), Date.parse(head.updatedAt) + 1)).toISOString();
    try {
      await commitCoordinated({ pathname: billsPath, operationId, expected: intent.expectedBills,
        deleted: false, updatedAt, source: "ui", payload: { ...envelope, updatedAt, data: { ...data, updatedAt,
          bills: (data.bills ?? current.bills).map(row => row?.id !== bill.id ? row : intent.hourlyExpense
            ? { ...row, nextDue: updatedBill.nextDue, anchorDay: updatedBill.anchorDay }
            : { ...row, nextDue: updatedBill.nextDue, serviceWindow: updatedBill.serviceWindow, coverFromLeftoverDue: undefined }),
          payments: [...(data.payments ?? current.payments), { ...payment, id: intent.operationId }],
        } },
      });
      return true;
    } catch (error) {
      if (!(error instanceof RevisionConflict)) throw error;
    }
  }
  if (await receipt(billsPath, operationId)) return true;
  await unlinkRejectedPayment(snapshot, intent);
  return false;
}

export async function recordMatchedExpenseBillPayment(request: MatchRequest) {
  const snapshot = await linkExpense(request);
  if (!await finishExpenseBillPayment(snapshot))
    throw new ProtocolError(409, "Төлбөрийн мэдээлэл өөрчлөгдсөн байна. Дахин оролдоно уу.");
  const { command, billId, dueDate, amount, date } = paymentIntent(snapshot)!;
  return { billName: command!.billName, billId, dueDate, amount, date, executedAt: snapshot.updatedAt };
}

export async function saveExpenseBillPayment(input: Partial<ExpensePaymentChange> | null) {
  const change = parseChange(input);
  if (!coordinatorEnabled() || !documentsConfigured())
    throw new ProtocolError(503, "Bill payment requires the storage coordinator.");
  if (!await finishExpenseBillPayment(await linkExpense(change)))
    throw new ProtocolError(409, "Bills changed while saving. Refresh and try again.");
  return change.operationId;
}

export async function handleExpenseBillPayment(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  try {
    return reply({ ok: true, operationId: await saveExpenseBillPayment(await readChange(request)) });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    return reply({ ok: false, error: "Could not confirm the bill payment. Retry when connected." }, 503);
  }
}
