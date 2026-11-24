import {
  commitCoordinated, coordinatorEnabled, coordinatorRequest, documentsConfigured,
  readCoordinatedHead, RevisionConflict,
} from "@/lib/coordinator-client";
import { hash, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import { getSpendCategories, type Expense } from "../types";
import { lifetimeExpenses } from "./archive";
import type { TransactionRow } from "./bank-ledger";
import { SPEND_BLOB_PATH } from "./paths";
import { spendDataFromDocument } from "./spend-blob";

export function canEditExpenseCategory(expense: Expense): boolean {
  return typeof expense.category === "string" && expense.category.length > 0
    && (!expense.kind || expense.kind === "spend") && !expense.bet && !expense.billId
    && !expense.billOccurrenceId && expense.category !== "savings" && expense.category !== "self_tax";
}

export function canEditTransactionCategory(row: TransactionRow): boolean {
  return row.bankOnly ? row.bank?.direction === "expense"
    : row.bank?.direction !== "income" && canEditExpenseCategory(row);
}

type CategoryChange = {
  operationId: string;
  expenseId: string;
  expectedCategory: string;
  category: string;
  bankOnly?: boolean;
};

async function readChange(request: Request): Promise<CategoryChange> {
  const raw = await request.text();
  if (raw.length > 4096) throw new ProtocolError(413, "Category change is too large.");
  let input;
  try { input = JSON.parse(raw); }
  catch { throw new ProtocolError(400, "Invalid category change."); }
  const valid = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 256;
  if (!input || !valid(input.operationId) || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.operationId)
      || !valid(input.expenseId) || !valid(input.expectedCategory) || !valid(input.category)
      || (input.bankOnly !== undefined && typeof input.bankOnly !== "boolean"))
    throw new ProtocolError(400, "Invalid category change.");
  const { operationId, expenseId, expectedCategory, category, bankOnly } = input;
  return { operationId, expenseId, expectedCategory, category, bankOnly };
}

type StoredSpend = {
  expenses: Expense[];
  archives?: { id: string; expenses: Expense[] }[];
  bankCategoryLabels?: { id: string; category: string }[];
  [key: string]: unknown;
};

function requireExpectedCategory(current: string, change: CategoryChange) {
  if (current === change.category) return false;
  if (current !== change.expectedCategory)
    throw new ProtocolError(409, "The category changed on another device. Review the latest category.");
  return true;
}

function categorize(data: ReturnType<typeof spendDataFromDocument>, raw: StoredSpend, change: CategoryChange): StoredSpend {
  const { expenseId, category } = change;
  if (!getSpendCategories(data.settings).some(option => option.id === category))
    throw new ProtocolError(409, "This category is no longer available.");
  if (change.bankOnly) {
    if (!data.bankTransactions?.some(row => row.id === expenseId && row.direction === "expense")
        || lifetimeExpenses(data).some(row => row.smsKey === expenseId))
      throw new ProtocolError(409, "This bank payment changed. Refresh the transaction list.");
    const labels = data.bankCategoryLabels ?? [];
    if (!requireExpectedCategory(labels.find(label => label.id === expenseId)?.category ?? "other", change))
      return raw;
    return { ...raw, bankCategoryLabels: [...labels.filter(label => label.id !== expenseId), { id: expenseId, category }] };
  }

  const current = data.expenses.find(row => row.id === expenseId);
  const archive = current ? undefined : [...data.archives].reverse().find(item => item.expenses.some(row => row.id === expenseId));
  const expense = current ?? archive?.expenses.find(row => row.id === expenseId);
  if (!expense || !canEditExpenseCategory(expense))
    throw new ProtocolError(409, "This expense is no longer editable.");
  if (!requireExpectedCategory(expense.category, change)) return raw;
  const { createdAt, smsKey } = expense;

  function editExpenses(rows: Expense[] | undefined) {
    const expenses = [...(rows ?? [])].reverse();
    const index = expenses.findIndex(row => row?.id === expenseId && row.category === change.expectedCategory
      && row.createdAt === createdAt && (row.smsKey || undefined) === smsKey);
    if (index < 0) throw new ProtocolError(409, "This expense is no longer editable.");
    expenses[index] = { ...expenses[index]!, category };
    return expenses.reverse();
  }
  if (!archive) return { ...raw, expenses: editExpenses(raw.expenses) };

  const archives = [...(raw.archives ?? [])];
  const index = archives.findIndex(item => item?.id === archive.id);
  if (index < 0) throw new ProtocolError(409, "This expense is no longer editable.");
  archives[index] = { ...archives[index]!, expenses: editExpenses(archives[index]!.expenses) };
  return { ...raw, archives };
}

async function changeCategory(change: CategoryChange) {
  const { operationId, expenseId, expectedCategory, category, bankOnly } = change;
  const commandHash = await hash({ expenseId, expectedCategory, category, ...(bankOnly ? { bankOnly } : {}) });
  for (let attempt = 0; attempt < 4; attempt++) {
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(SPEND_BLOB_PATH)}&operationId=${encodeURIComponent(operationId)}`,
    );
    if (receipt) {
      if ((receipt.snapshot.payload as { categoryChangeHash?: string })?.categoryChangeHash !== commandHash)
        throw new ProtocolError(409, "This category operation was already used.");
      return;
    }

    const head = await readCoordinatedHead(SPEND_BLOB_PATH);
    if (!head || head.deleted) throw new ProtocolError(404, "This expense is no longer available.");
    const data = spendDataFromDocument(head.payload);
    const payload = head.payload as { data?: StoredSpend; [key: string]: unknown };
    const raw = (payload.data ?? payload) as StoredSpend;
    const next = categorize(data, raw, change);
    if (next === raw) return;
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(head.updatedAt) + 1)).toISOString();
    try {
      await commitCoordinated({
        pathname: SPEND_BLOB_PATH, operationId, expected: { generation: head.generation, revision: head.revision },
        payload: { ...(payload.data === undefined ? {} : payload), updatedAt,
          data: { ...next, updatedAt }, categoryChangeHash: commandHash },
        updatedAt, deleted: false, source: "ui",
      });
      return;
    } catch (error) {
      if (!(error instanceof RevisionConflict)) throw error;
    }
  }
  throw new ProtocolError(409, "Spend changed while saving. Review the latest category and try again.");
}

export async function handleExpenseCategory(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!coordinatorEnabled() || !documentsConfigured())
    return reply({ ok: false, error: "Category editing requires the storage coordinator." }, 503);
  try {
    const change = await readChange(request);
    await changeCategory(change);
    return reply({ ok: true, category: change.category });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    return reply({ ok: false, error: "Could not confirm the category change. Retry when connected." }, 503);
  }
}
