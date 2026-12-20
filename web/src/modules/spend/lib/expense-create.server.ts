import {
  commitCoordinated, coordinatorEnabled, coordinatorRequest, documentsConfigured,
  readCoordinatedHead, RevisionConflict,
} from "@/lib/coordinator-client";
import { hash, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import { getSpendCategories, isTrackingEnabled } from "../types";
import { addExpense } from "./apply-expense";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

export type ExpenseCreate = {
  operationId: string;
  amount: number;
  note: string;
  category: string;
  date: string;
  currency: string;
};

export function validExpenseAmount(amount: number) {
  return amount > 0 && Number.isSafeInteger(Math.round(amount * 100)) && Math.round(amount * 100) / 100 === amount;
}

/** Preserve fields unknown to this version when writing just one new expense. */
export function unpackSpendWrite(payload: unknown) {
  const current = spendDataFromDocument(payload);
  const stored = payload as { data?: Record<string, unknown>; [key: string]: unknown } | null;
  const envelope = stored?.data === undefined ? {} : stored;
  const storedData = stored?.data ?? stored;
  if (!storedData) return { current, envelope, raw: { ...current } };
  const { quickCommand: _receipt, lifeTrackingState: _state, lifeInboxReminder: _reminder, ...raw } = storedData;
  return { current, envelope, raw };
}

export function prepareExpenseCreation(payload: unknown, command: ExpenseCreate, stamp: Date) {
  const { current, envelope, raw } = unpackSpendWrite(payload);
  if (!isTrackingEnabled(current.settings)) throw new ProtocolError(409, "Зарлагын бүртгэл унтраалттай байна.");
  if (command.currency !== current.settings.currency)
    throw new ProtocolError(409, "Зарлагын валют өөрчлөгдсөн байна. Гүйлгээгээ шинэчлээд дүнгээ шалгана уу.");
  const category = getSpendCategories(current.settings).find(option => option.id === command.category);
  if (!category) throw new ProtocolError(409, "Сонгосон ангилал боломжгүй болсон байна. Гүйлгээгээ шинэчилнэ үү.");

  const { expense } = addExpense(current, { ...command, id: command.operationId }, stamp);
  const expenses = Array.isArray(raw.expenses) ? raw.expenses : current.expenses;
  const updatedAt = stamp.toISOString();
  return { category, expense, payload: { ...envelope, updatedAt, data: { ...raw, updatedAt, expenses: [expense, ...expenses] } } };
}

function readCommand(raw: string): ExpenseCreate {
  if (raw.length > 8192) throw new ProtocolError(413, "Зарлагын мэдээлэл хэт урт байна.");
  let input: Partial<ExpenseCreate> | null;
  try { input = JSON.parse(raw); }
  catch { throw new ProtocolError(400, "Зарлагын мэдээлэл буруу байна."); }
  if (!input || typeof input.operationId !== "string" || !/^[\da-f]{32}$/.test(input.operationId)
      || typeof input.amount !== "number" || !validExpenseAmount(input.amount)
      || typeof input.note !== "string" || input.note.length > 1000
      || typeof input.category !== "string" || !input.category || input.category.length > 256
      || typeof input.currency !== "string" || !input.currency || input.currency.length > 32
      || typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new ProtocolError(400, "Дүн, огноо болон ангиллаа шалгана уу.");
  }
  const day = new Date(`${input.date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== input.date || input.date.startsWith("0000-")) {
    throw new ProtocolError(400, "Зарлагын огноо буруу байна.");
  }
  const { operationId, amount, category, date, currency, note } = input;
  return { operationId, amount, category, date, currency, note: note.trim() };
}

async function createExpense({ operationId, ...command }: ExpenseCreate) {
  const fingerprint = await hash(command);
  const pathQuery = `pathname=${encodeURIComponent(SPEND_BLOB_PATH)}`;

  async function hasReceipt() {
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?${pathQuery}&operationId=${encodeURIComponent(operationId)}`,
    );
    if (!receipt) return false;
    if ((receipt.snapshot.payload as { expenseCreateHash?: string } | null)?.expenseCreateHash !== fingerprint)
      throw new ProtocolError(409, "Энэ үйлдлийн дугаар өөр хүсэлтэд ашиглагдсан байна.");
    return true;
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    const head = await readCoordinatedHead(SPEND_BLOB_PATH);
    if (await hasReceipt()) return;
    if (!head) throw new ProtocolError(503, "Зарлагын хадгалалт хараахан бэлэн биш байна.");
    const stamp = new Date(Math.max(Date.now(), Date.parse(head.updatedAt) + 1));
    const updatedAt = stamp.toISOString();
    const { payload } = prepareExpenseCreation(head.payload, { ...command, operationId }, stamp);
    try {
      await commitCoordinated({
        pathname: SPEND_BLOB_PATH,
        operationId,
        expected: { generation: head.generation, revision: head.revision },
        payload: { ...payload, expenseCreateHash: fingerprint },
        updatedAt,
        deleted: false,
        source: "ui",
      });
      return;
    } catch (error) {
      if (!(error instanceof RevisionConflict)) {
        if (await hasReceipt()) return;
        throw error;
      }
    }
  }
  throw new ProtocolError(503, "Гүйлгээ зэрэг шинэчлэгдэж байна. Хүсэлтээ дахин шалгана уу.");
}

export async function handleExpenseCreate(request: Request) {
  const reply = (body: { ok: boolean; id?: string; error?: string }, status = 200) => Response.json({ version: 1, ...body }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false }, 401);
  if (!coordinatorEnabled() || !documentsConfigured())
    return reply({ ok: false, error: "Зарлага хадгалах үйлчилгээ бэлэн биш байна." }, 503);
  try {
    const command = readCommand(await request.text());
    await createExpense(command);
    return reply({ ok: true, id: command.operationId });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    return reply({ ok: false, error: "Зарлага хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин шалгана уу." }, 503);
  }
}
