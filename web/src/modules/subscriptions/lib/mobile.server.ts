import {
  coordinatorEnabled, coordinatorRequest, documentsConfigured, RevisionConflict,
} from "@/lib/coordinator-client";
import { modifyDocument, type DocumentUpdate, type StoredDocument } from "@/lib/db/storage";
import { currencies } from "@/lib/fx/types";
import { sameJson } from "@/lib/merge";
import { hash, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import { subscriptionsFromPayload } from "./blob";
import { paymentSchedules } from "./calc";
import { applyBillEdit } from "./edit";
import { hourlyProjection, hourlyRefill, refreshHourlyDue, type HourlyCredit } from "./hourly";
import { categories, validDate, type Bill, type SubscriptionsData } from "./types";

const pathname = "subscriptions/data.json";
type BillFields = Pick<Bill, "name" | "amount" | "category" | "frequency" | "nextDue" | "autopay" | "notes">
  & { currency: string; essential: boolean; remarks: string; hourlyCredit?: HourlyCredit };
type BillChange = { operationId: string; id: string | null; expected: BillFields | null; bill: BillFields };

function fields(bill: Bill): BillFields {
  const { name, amount, category, frequency, nextDue, autopay, notes } = bill;
  return { name, amount, category, frequency, nextDue, autopay, notes,
    ...(frequency === "hourly" && { hourlyCredit: bill.hourlyCredit }),
    currency: bill.currency ?? "MNT", essential: bill.essential === true, remarks: bill.remarks ?? "" };
}

export function billEditing(data: SubscriptionsData, enablePayments = false, workspace = false) {
  const due = new Map(enablePayments ? paymentSchedules(data).map(bill => [bill.id, bill.nextDue]) : []);
  return {
    categories,
    currencies,
    items: data.bills.filter(bill => bill.frequency !== "hourly")
      .map(bill => ({ id: bill.id, paused: bill.paused, fields: fields(bill), paymentDue: due.get(bill.id) })),
    hourlyItems: workspace ? data.bills.filter(bill => bill.frequency === "hourly" && bill.hourlyCredit)
      .map(bill => {
        const projected = hourlyProjection(bill, data.payments);
        return {
          id: bill.id, paused: bill.paused, fields: fields(bill), paymentDue: due.get(bill.id),
          projectedCredit: projected && projected !== bill.hourlyCredit
            ? { balance: projected.balance, observedAt: projected.observedAt } : undefined,
        };
      }) : undefined,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readFields(value: unknown): BillFields {
  const bill = record(value);
  if (!bill || typeof bill.name !== "string" || typeof bill.amount !== "number" ||
      !Number.isFinite(bill.amount) || bill.amount < 0 ||
      typeof bill.currency !== "string" || !/^[A-Z]{3}$/.test(bill.currency) ||
      !categories.some(category => category === bill.category) ||
      (bill.frequency !== "monthly" && bill.frequency !== "yearly" && bill.frequency !== "hourly") || !validDate(bill.nextDue) ||
      typeof bill.autopay !== "boolean" || typeof bill.essential !== "boolean" ||
      typeof bill.remarks !== "string" || typeof bill.notes !== "string") {
    throw new ProtocolError(400, "Check the bill details and try again.");
  }
  const fields: BillFields = {
    name: bill.name, amount: bill.amount, currency: bill.currency, category: bill.category as Bill["category"],
    frequency: bill.frequency, nextDue: bill.nextDue, autopay: bill.autopay,
    essential: bill.essential, remarks: bill.remarks, notes: bill.notes,
  };
  if (fields.frequency === "hourly") {
    const credit = record(bill.hourlyCredit);
    if (!credit || typeof credit.balance !== "string" || typeof credit.rate !== "string" ||
        typeof credit.threshold !== "string" || typeof credit.observedAt !== "string" || fields.amount <= 0)
      throw new ProtocolError(400, "Check the hourly refill details.");
    const { balance, rate, threshold, observedAt } = credit;
    fields.hourlyCredit = { balance, rate, threshold, observedAt };
    const forecast = hourlyRefill(fields.hourlyCredit);
    if (!forecast) throw new ProtocolError(400, "Check the hourly rate, threshold, balance and observation time.");
    fields.nextDue = forecast.nextDue;
  }
  return fields;
}

async function readChange(request: Request): Promise<BillChange> {
  const raw = await request.text();
  if (raw.length > 16_384) throw new ProtocolError(413, "Bill details are too large.");
  let input: Record<string, unknown> | null;
  try { input = record(JSON.parse(raw)); }
  catch { throw new ProtocolError(400, "Invalid bill request."); }
  if (!input || typeof input.operationId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.operationId) ||
      !(input.id === null || (typeof input.id === "string" && input.id.length > 0 && input.id.length <= 256)) ||
      (input.id === null) !== (input.expected === null)) {
    throw new ProtocolError(400, "Invalid bill request.");
  }
  const expected = input.expected === null ? null : readFields(input.expected);
  const bill = readFields(input.bill);
  if ((bill.frequency === "hourly") !== (expected?.frequency === "hourly") ||
      (bill.frequency === "hourly" && (bill.autopay !== expected?.autopay || bill.remarks !== expected?.remarks)))
    throw new ProtocolError(400, "Hourly bills can only be edited in hourly mode.");
  if (((!bill.name.trim() || bill.name.length > 100) && bill.name !== expected?.name) ||
      (bill.amount !== Number(bill.amount.toFixed(2)) && bill.amount !== expected?.amount) ||
      ((bill.nextDue < "1900-01-01" || bill.nextDue > "9998-12-31") && bill.nextDue !== expected?.nextDue) ||
      (bill.remarks.length > 1000 && bill.remarks !== expected?.remarks) ||
      (bill.notes.length > 1000 && bill.notes !== expected?.notes)) {
    throw new ProtocolError(400, "Check the bill name, amount, due date and text lengths.");
  }
  return { operationId: input.operationId, id: input.id, expected, bill };
}

function editBill(current: Bill, expected: BillFields, edited: BillFields) {
  const latest = fields(current);
  const changed = (Object.keys(expected) as (keyof BillFields)[]).filter(key =>
    !(key === "nextDue" && current.frequency === "hourly") && !sameJson(expected[key], edited[key]));
  if (changed.some(key => !sameJson(latest[key], expected[key]) && !sameJson(latest[key], edited[key])))
    throw new ProtocolError(409, "This bill changed on another device. Review the latest bill before saving again.");
  if (changed.every(key => sameJson(latest[key], edited[key]))) return current;
  const next = applyBillEdit({ ...current, ...expected }, { ...current, ...edited }, current);
  if (next.electricityAccountCode && (next.currency !== "MNT" || next.frequency !== "monthly"))
    throw new ProtocolError(400, "Linked electricity bills must stay monthly and in MNT.");
  if (next.nextDue !== current.nextDue) {
    next.anchorDay = Number(next.nextDue.slice(8));
    delete next.coverFromLeftoverDue;
  }
  return next;
}

function billDocumentChange(row: StoredDocument | null, change: BillChange, commandHash: string): DocumentUpdate<string> {
  const payload = record(row?.payload);
  const envelope = record(payload?.data) ? payload : null;
  const stored = record(payload?.data) ?? payload ?? {};
  const current = subscriptionsFromPayload(row?.payload);
  const id = change.id ?? change.operationId;
  const oldBill = current.bills.find(item => item.id === id);
  const rawBills = Array.isArray(stored.bills) ? stored.bills : current.bills;
  let bills: unknown[];
  if (change.expected) {
    if (!oldBill || (oldBill.frequency === "hourly") !== (change.expected.frequency === "hourly") ||
        rawBills.filter(item => record(item)?.id === id).length !== 1)
      throw new ProtocolError(409, "This bill is no longer available.");
    const updated = refreshHourlyDue(editBill(oldBill, change.expected, change.bill), current.payments);
    if (updated === oldBill) return { value: id, save: null };
    bills = rawBills.map(item => record(item)?.id === id ? updated : item);
  } else {
    if (rawBills.some(item => record(item)?.id === id))
      throw new ProtocolError(409, "This bill ID is already in use.");
    bills = [...rawBills, { ...change.bill, id, anchorDay: Number(change.bill.nextDue.slice(8)), paused: false } satisfies Bill];
  }
  const updatedAt = new Date(Math.max(Date.now(), row ? row.updatedAt.getTime() + 1 : 0));
  const iso = updatedAt.toISOString();
  return { value: id, save: { updatedAt, payload: {
    ...envelope, updatedAt: iso, billChangeHash: commandHash,
    data: { version: 1, payments: [], ...stored, updatedAt: iso, bills },
  } } };
}

async function saveBill(change: BillChange) {
  const { operationId, id, expected, bill } = change;
  const commandHash = await hash({ id, expected, bill });
  async function accepted() {
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(pathname)}&operationId=${encodeURIComponent(operationId)}`,
    );
    if (!receipt) return false;
    if (record(receipt.snapshot.payload)?.billChangeHash !== commandHash)
      throw new ProtocolError(409, "This bill save was already used.");
    return true;
  }
  if (await accepted()) return id ?? operationId;
  try {
    return await modifyDocument(pathname, row => billDocumentChange(row, change, commandHash), "ui", operationId);
  } catch (error) {
    // The same operation may have committed while this request was retrying.
    if (await accepted()) return id ?? operationId;
    throw error;
  }
}

export async function handleBillsMobile(request: Request) {
  const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false, error: "Unauthorized." }, 401);
  if (!coordinatorEnabled() || !documentsConfigured())
    return reply({ ok: false, error: "Bill editing requires the storage coordinator." }, 503);
  try {
    return reply({ ok: true, id: await saveBill(await readChange(request)) });
  } catch (error) {
    if (error instanceof ProtocolError) return reply({ ok: false, error: error.code }, error.status);
    if (error instanceof RevisionConflict) return reply({ ok: false, error: error.message }, 409);
    return reply({ ok: false, error: "Could not confirm the bill save. Retry when connected." }, 503);
  }
}
