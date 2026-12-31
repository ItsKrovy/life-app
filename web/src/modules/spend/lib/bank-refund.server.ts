import { coordinatorEnabled, coordinatorRequest, documentsConfigured, RevisionConflict } from "@/lib/coordinator-client";
import { modifyDocument } from "@/lib/db/storage";
import { hash, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import type { AppData, Expense } from "../types";
import { applyBankRefund, isBankRefundRevision, type BankRefundChange } from "./bank-refund";
import { unpackSpendWrite } from "./expense-create.server";
import { SPEND_BLOB_PATH } from "./spend-blob";

function parseChange(input: unknown): BankRefundChange {
  const invalid = () => new ProtocolError(400, "Буцаалтын мэдээлэл буруу байна.");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const { operationId, debitId, creditId, linked, expectedLinkedAt } = input as Partial<BankRefundChange>;
  const validId = (id: unknown): id is string => typeof id === "string" && /^\S{1,256}$/.test(id);
  if (typeof operationId !== "string" || !/^[a-f0-9]{32}$/.test(operationId)
      || !validId(debitId) || !validId(creditId) || debitId === creditId || typeof linked !== "boolean"
      || Object.keys(input).some(key => !["operationId", "debitId", "creditId", "linked", "expectedLinkedAt"].includes(key)))
    throw invalid();
  if (linked) {
    // Native serializers may include a null optional field.
    if (expectedLinkedAt != null) throw invalid();
    return { operationId, debitId, creditId, linked };
  }
  if (!isBankRefundRevision(expectedLinkedAt)) throw invalid();
  return { operationId, debitId, creditId, linked, expectedLinkedAt };
}

/** Only copy the changed annotation back to the original receipt's expense, if one exists. */
function refundPayload(payload: unknown, change: BankRefundChange, updatedAt: string) {
  const { current, envelope, raw: stored } = unpackSpendWrite(payload);
  const next = applyBankRefund(current, change, updatedAt);
  const raw = stored as Partial<AppData>;
  const { debitId } = change;
  const link = next.bankRefundLinks?.find(row => row.id === debitId);
  const otherLinks = Array.isArray(raw.bankRefundLinks) ? raw.bankRefundLinks.filter(row => row?.id !== debitId) : [];
  const data = { ...raw, updatedAt, bankRefundLinks: link ? [...otherLinks, link] : otherLinks };
  const expense = next.expenses.find(row => row.smsKey === debitId)
    ?? next.archives.flatMap(archive => archive.expenses).find(row => row.smsKey === debitId);
  let patched = false;
  const patch = (row: Expense) => {
    if (row?.smsKey !== debitId) return row;
    // A stale manual amount without a mark is ignored on read. Giving that
    // record a new refundedAt would otherwise activate a second cash credit.
    if (patched || !expense || row.id !== expense.id || row.refundAmount != null)
      throw new ProtocolError(409, "Зарлагын бүртгэл зөрүүтэй байна. Гүйлгээгээ шинэчилнэ үү.");
    patched = true;
    return { ...row, refundedAt: expense.refundedAt };
  };
  if (Array.isArray(raw.expenses)) data.expenses = raw.expenses.map(patch);
  if (Array.isArray(raw.archives)) data.archives = raw.archives.map(archive =>
    Array.isArray(archive?.expenses) ? { ...archive, expenses: archive.expenses.map(patch) } : archive);
  return { ...envelope, updatedAt, data };
}

export async function runBankRefund(input: unknown) {
  const change = parseChange(input);
  if (!coordinatorEnabled() || !documentsConfigured())
    throw new ProtocolError(503, "Буцаалт холбох үйлчилгээ түр боломжгүй байна.");
  const { operationId } = change;
  const fingerprint = await hash(change);
  async function accepted() {
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(SPEND_BLOB_PATH)}&operationId=${operationId}`,
    );
    if (!receipt) return false;
    if ((receipt.snapshot.payload as { bankRefundHash?: string } | null)?.bankRefundHash !== fingerprint)
      throw new ProtocolError(409, "Энэ үйлдлийн дугаарыг өөр хүсэлтэд ашигласан байна.");
    return true;
  }
  if (await accepted()) return operationId;
  try {
    await modifyDocument(SPEND_BLOB_PATH, row => {
      if (!row) throw new ProtocolError(409, "Гүйлгээ олдсонгүй. Жагсаалтаа шинэчилнэ үү.");
      const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
      const payload = refundPayload(row.payload, change, updatedAt.toISOString());
      return { value: null, save: { updatedAt, payload: { ...payload, bankRefundHash: fingerprint } } };
    }, "ui", operationId);
  } catch (error) {
    // Another retry may have committed this same operation between the read and write.
    if (!await accepted()) throw error;
  }
  return operationId;
}

export function bankRefundError(error: unknown) {
  if (error instanceof ProtocolError) return { status: error.status, error: error.code };
  if (error instanceof RevisionConflict) return { status: 409, error: "Гүйлгээ өөрчлөгдлөө. Шинэчлээд дахин оролдоно уу." };
  return { status: 503, error: "Буцаалтын холбоос хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин шалгана уу." };
}

export async function handleBankRefund(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (request.headers.has("origin")) throw new ProtocolError(401, "Unauthorized.");
    const raw = await request.text();
    if (raw.length > 4096) throw new ProtocolError(413, "Хүсэлтийн хэмжээ хэтэрсэн.");
    let input: unknown;
    try { input = JSON.parse(raw); }
    catch { throw new ProtocolError(400, "Буцаалтын мэдээлэл буруу байна."); }
    const id = await runBankRefund(input);
    return Response.json({ version: 1, ok: true, id }, { headers });
  } catch (cause) {
    const { status, error } = bankRefundError(cause);
    return Response.json({ version: 1, ok: false, error }, { status, headers });
  }
}
