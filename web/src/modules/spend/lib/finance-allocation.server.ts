import { commitCoordinated, coordinatorEnabled, coordinatorRequest, documentsConfigured, readCoordinated, RevisionConflict } from "@/lib/coordinator-client";
import { modifyDocument, modifyLegacyDocumentPair } from "@/lib/db/storage";
import { hash, matches, ProtocolError, type Receipt, type Snapshot, type Version } from "@/lib/storage-protocol";
import { calendarDateInTimeZone, nowInTimeZone } from "@/lib/timezone";
import type { PlannerSettings } from "@/modules/savings/lib/defaults";
import { PLANNER_BLOB_PATH, plannerSettingsFromDocument } from "@/modules/savings/lib/planner-blob";
import { recordTransfer } from "@/modules/savings/lib/record-transfer.server";
import { RETIREMENT_ACCOUNT_ID } from "@/modules/savings/lib/goals";
import type { AppData, Expense } from "../types";
import { lifetimeExpenses } from "./archive";
import {
  allocateExpense, applyLoanChange, findAllocationExpense, parseFinanceChange,
  replaceAllocationExpense, type DepositExpense,
} from "./finance-allocation";
import { recommendLoanPlan } from "./loan-recommendation.server";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";

type DepositIntent = {
  expected: Version;
  operationId: string;
  targetId: string;
  expense: Pick<Expense, "id" | "amount" | "date" | "note">;
  previous: Pick<Expense, "kind" | "category" | "taxedAmount" | "amount">;
};

const financeTimeZone = "Asia/Ulaanbaatar";

function spendPayload(data: AppData, at: string) {
  return { updatedAt: at, data: { ...data, updatedAt: at } };
}

function nextTimestamp(previous: string | Date | undefined, now = Date.now()) {
  return new Date(Math.max(now, previous ? new Date(previous).getTime() + 1 : now)).toISOString();
}

function requirePlanner(payload: unknown) {
  const planner = plannerSettingsFromDocument(payload);
  if (!planner) throw new ProtocolError(409, "Эхлээд Хадгаламж хэсэгт дансаа тохируулна уу.");
  return planner;
}

function applyDeposit(planner: PlannerSettings, targetId: string, expense: DepositIntent["expense"], operationId: string) {
  if (targetId !== RETIREMENT_ACCOUNT_ID && !planner.goals.accounts.some(account => account.id === targetId && !account.archived))
    throw new ProtocolError(409, "Хадгаламжийн данс өөрчлөгдсөн байна. Дансаа дахин сонгоно уу.");
  if (planner.depositHistory.some(deposit => deposit.source === "spend" && deposit.sourceId === expense.id)
    || planner.goals.transactions.some(deposit => deposit.sourceExpenseId === expense.id))
    throw new ProtocolError(409, "Энэ гүйлгээг хадгаламжид бүртгэсэн байна.");
  return recordTransfer(planner, { id: depositOperation(operationId), accountId: targetId,
    amount: expense.amount, note: expense.note.slice(0, 240), date: expense.date }, expense.id);
}

const depositOperation = (id: string) => `finance-${id}`;
const receipt = async (pathname: string, operationId: string) => (await coordinatorRequest<{ receipt: Receipt | null }>(
  `/receipt?pathname=${encodeURIComponent(pathname)}&operationId=${encodeURIComponent(operationId)}`,
)).receipt;
const posted = (snapshot: Snapshot) => snapshot.payload as { financeFingerprint?: string; financeDeposit?: DepositIntent } | null;

async function reserveCoordinatedDeposit(fingerprint: string, change: DepositExpense): Promise<Snapshot> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const saved = await receipt(SPEND_BLOB_PATH, change.operationId);
    if (saved) {
      if (posted(saved.snapshot)?.financeFingerprint !== fingerprint)
        throw new ProtocolError(409, "Энэ хүсэлтийн дугаарыг өмнө ашигласан байна.");
      return saved.snapshot;
    }
    const [head, planner] = await Promise.all([readCoordinated(SPEND_BLOB_PATH), readCoordinated(PLANNER_BLOB_PATH)]);
    const data = spendDataFromDocument(head.payload);
    if (data.settings.currency !== "MNT") throw new ProtocolError(400, "Хадгаламжид зөвхөн MNT гүйлгээ бүртгэнэ.");
    const expense = findAllocationExpense(data, change.expense, "savings");
    const { id, amount, date, note, category, kind, taxedAmount } = expense;
    const deposit = { id, amount: change.expense.amount, date, note };
    applyDeposit(requirePlanner(planner.payload), change.targetId, deposit, change.operationId);
    const financeDeposit: DepositIntent = {
      expected: { generation: planner.generation, revision: planner.revision },
      operationId: change.operationId, targetId: change.targetId,
      expense: deposit, previous: { category, kind, taxedAmount, amount },
    };
    const updatedAt = nextTimestamp(head.updatedAt);
    const next = replaceAllocationExpense(data, expense, allocateExpense(expense, "savings", change, deposit.amount));
    try {
      return await commitCoordinated({ pathname: SPEND_BLOB_PATH, operationId: change.operationId,
        expected: { generation: head.generation, revision: head.revision }, deleted: false, source: "ui", updatedAt,
        payload: { ...spendPayload(next, updatedAt), financeFingerprint: fingerprint, financeDeposit },
      });
    } catch (error) { if (!(error instanceof RevisionConflict)) throw error; }
  }
  throw new RevisionConflict();
}

/** Coordinator retries the destination commit even if the initiating client went offline. */
export async function finishFinanceDeposit(snapshot: Snapshot): Promise<boolean> {
  const intent = posted(snapshot)?.financeDeposit;
  if (!intent || intent.operationId !== snapshot.operationId) return true;
  const operationId = depositOperation(intent.operationId);
  if (await receipt(PLANNER_BLOB_PATH, operationId)) return true;
  const planner = await readCoordinated(PLANNER_BLOB_PATH);
  if (matches(planner, intent.expected)) {
    const settings = applyDeposit(requirePlanner(planner.payload), intent.targetId, intent.expense, intent.operationId);
    const updatedAt = nextTimestamp(planner.updatedAt);
    try {
      await commitCoordinated({ pathname: PLANNER_BLOB_PATH, expected: intent.expected, operationId, updatedAt,
        payload: { settings, updatedAt }, source: "ui", deleted: false });
      return true;
    } catch (error) { if (!(error instanceof RevisionConflict)) throw error; }
  }
  // A later planner revision fences off this exact deposit. The receipt tells
  // us whether it won before that revision advanced.
  if (await receipt(PLANNER_BLOB_PATH, operationId)) return true;
  await modifyDocument(SPEND_BLOB_PATH, row => {
    const data = spendDataFromDocument(row?.payload);
    const linked = lifetimeExpenses(data).find(expense => expense.id === intent.expense.id
      && expense.financeAllocation?.operationId === intent.operationId);
    if (!linked) return { value: null, save: null };
    const updatedAt = nextTimestamp(row?.updatedAt);
    const restored = { ...linked, ...intent.previous, kind: intent.previous.kind, taxedAmount: intent.previous.taxedAmount };
    delete restored.financeAllocation;
    const next = replaceAllocationExpense(data, linked, restored);
    return { value: null, save: { payload: spendPayload(next, updatedAt), updatedAt: new Date(updatedAt) } };
  }, "ui", `restore-${intent.operationId}`);
  return false;
}

export async function runFinanceChange(raw: unknown) {
  const change = parseFinanceChange(raw);
  if (!documentsConfigured()) throw new ProtocolError(503, "Өгөгдөл хадгалах үйлчилгээ түр боломжгүй байна.");
  const { operationId } = change;
  const instant = new Date();
  const today = calendarDateInTimeZone(financeTimeZone, instant);
  if (change.action === "suggest-loans")
    return { ok: true as const, operationId, recommendation: await recommendLoanPlan(nowInTimeZone(financeTimeZone, instant)) };
  const fingerprint = await hash(JSON.parse(JSON.stringify(change)));

  if (change.action === "deposit-expense") {
    if (coordinatorEnabled()) {
      const accepted = await reserveCoordinatedDeposit(fingerprint, change);
      if (!await finishFinanceDeposit(accepted))
        throw new ProtocolError(409, "Хадгаламжийн дансны мэдээлэл өөрчлөгдлөө. Дахин оролдоно уу.");
    } else {
      await modifyLegacyDocumentPair([SPEND_BLOB_PATH, PLANNER_BLOB_PATH], [operationId, depositOperation(operationId)], ([spend, planner]) => {
        const data = spendDataFromDocument(spend?.payload);
        const linked = lifetimeExpenses(data).find(row => row.id === change.expense.id);
        if (linked?.financeAllocation?.kind === "savings" && linked.financeAllocation.targetId === change.targetId
          && linked.amount === change.expense.amount && linked.date === change.expense.date) return [null, null];
        if (data.settings.currency !== "MNT") throw new ProtocolError(400, "Хадгаламжид зөвхөн MNT гүйлгээ бүртгэнэ.");
        const expense = findAllocationExpense(data, change.expense, "savings");
        const settings = applyDeposit(requirePlanner(planner?.payload), change.targetId, { ...change.expense, note: expense.note }, operationId);
        const at = nextTimestamp(spend?.updatedAt);
        const plannerAt = nextTimestamp(planner?.updatedAt);
        const next = replaceAllocationExpense(data, expense, allocateExpense(expense, "savings", change, change.expense.amount));
        return [
          { payload: spendPayload(next, at), updatedAt: new Date(at) },
          { payload: { settings, updatedAt: plannerAt }, updatedAt: new Date(plannerAt) },
        ];
      });
    }
  } else {
    const checkReceipt = async () => {
      if (!coordinatorEnabled()) return false;
      const saved = await receipt(SPEND_BLOB_PATH, operationId);
      if (!saved) return false;
      if (posted(saved.snapshot)?.financeFingerprint !== fingerprint)
        throw new ProtocolError(409, "Энэ хүсэлтийн дугаарыг өмнө ашигласан байна.");
      return true;
    };
    if (await checkReceipt()) return { ok: true as const, operationId };
    try {
      await modifyDocument(SPEND_BLOB_PATH, row => {
        const data = spendDataFromDocument(row?.payload);
        const at = nextTimestamp(row?.updatedAt);
        const next = applyLoanChange(data, change, at, today);
        return { value: null, save: next === data ? null : {
          payload: { ...spendPayload(next, at), financeFingerprint: fingerprint }, updatedAt: new Date(at),
        } };
      }, "ui", operationId);
    } catch (error) { if (!await checkReceipt()) throw error; }
  }
  return { ok: true as const, operationId };
}

export function financeError(error: unknown) {
  if (error instanceof ProtocolError) return { status: error.status, error: error.code };
  if (error instanceof RevisionConflict) return { status: 409, error: "Өөр төхөөрөмжөөс өөрчилсөн байна. Шинэчлээд дахин оролдоно уу." };
  console.error("Finance allocation request failed", error instanceof Error ? error.name : "unknown");
  return { status: 503, error: "Хүсэлтийг баталгаажуулж чадсангүй. Дахин оролдоно уу." };
}

export async function handleFinanceAllocation(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.headers.has("origin")) return Response.json({ ok: false }, { status: 401, headers });
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new ProtocolError(413, "Хүсэлтийн хэмжээ хэтэрсэн.");
    let input: unknown;
    try { input = JSON.parse(raw); }
    catch { throw new ProtocolError(400, "Хүсэлтийн өгөгдөл буруу байна."); }
    return Response.json(await runFinanceChange(input), { headers });
  } catch (cause) {
    const { status, error } = financeError(cause);
    return Response.json({ ok: false, error }, { status, headers });
  }
}
