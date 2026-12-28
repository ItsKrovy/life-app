import { coordinatorEnabled, readCoordinatedHead } from "@/lib/coordinator-client";
import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { hash, ProtocolError } from "@/lib/storage-protocol";
import { AI_DATA_PATH } from "@/modules/ai/lib/types";
import { calendarDateInTimeZone, nowInTimeZone } from "@/lib/timezone";
import type { AppData } from "../types";
import { cents, correctionMatches, GOLOMT_SENDERS, receiptWindow, validCorrection, validMoney, type BankSwitch, type BankSwitchCommand } from "./bank-switch";
import { belongsToCycle, latestRevenue, survivalSnapshot } from "./revenue";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "./spend-blob";
import { SPEND_LOGS_PATH, SPEND_SUMMARY_PATH } from "./paths";
import { SALARY_LOGS_PATH } from "./salary-logs";

const financialPaths = [SPEND_BLOB_PATH, SPEND_SUMMARY_PATH, SPEND_LOGS_PATH, SALARY_LOGS_PATH,
  "state/planner.json", "subscriptions/data.json", "finance/data.json", AI_DATA_PATH];
const fail = (message: string): never => { throw new ProtocolError(409, message); };
const stale = () => fail("Төлөв өөрчлөгдсөн байна. Мэдээллээ шинэчилж дахин шалгана уу.");

function validate(command: BankSwitchCommand) {
  const id = (value: unknown) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  if (!command || !id(command.operationId) || typeof command.cycleId !== "string" ||
      !command.cycleId || command.cycleId.length > 256 || (command.switchId != null && !id(command.switchId)) ||
      (command.action !== "start" && !command.switchId) ||
      (command.correctionId != null && !id(command.correctionId)) ||
      !["start", "correct", "confirm", "undo"].includes(command.action) ||
      (command.action === "correct" && (!validCorrection(command) || command.operationId === command.switchId ||
        (command.sender != null && !GOLOMT_SENDERS.includes(command.sender)))) ||
      (command.action === "start" && (!GOLOMT_SENDERS.includes(command.sender) ||
        ![command.tdb, command.opening, command.fee].every(validMoney) || command.tdb <= command.fee ||
        !Number.isSafeInteger(cents(command.opening) + cents(command.tdb)))) ||
      (command.action === "confirm" && !validMoney(command.available))) {
    throw new ProtocolError(400, "Банк, дүн, шимтгэл болон мөчлөгөө шалгана уу.");
  }
}

function backupPath(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid backup key");
  return `spend/bank-switch/${digest}/data.json`;
}

async function verifiedBackup(digest: string) {
  const saved = await loadDocument(backupPath(digest));
  if (!saved || await hash(saved.payload) !== digest) throw new Error("Backup verification failed");
  return saved.payload;
}

// Use the same authority as each original document. A failed or interrupted
// backup leaves only immutable, reusable copies. No active switch exists yet.
async function backupFinancialData(spend: unknown): Promise<Record<string, string>> {
  const copies: Record<string, string> = {};
  await Promise.all(financialPaths.map(async path => {
    const row = path === SPEND_BLOB_PATH ? { payload: spend } :
      coordinatorEnabled() ? await readCoordinatedHead(path) : await loadDocument(path);
    if (!row || ("deleted" in row && row.deleted) || row.payload == null) return;
    const payload = row.payload;
    const digest = await hash(payload);
    await modifyDocument(backupPath(digest), current => ({
      save: current ? null : { payload }, value: null,
    }), "system");
    await verifiedBackup(digest);
    copies[path] = digest;
  }));
  return copies;
}

/** Patch the raw spend document, never round-trip legacy rows through normalization. */
export function switchPayload(payload: unknown, state: BankSwitch, now: Date, restored?: unknown) {
  const envelope = payload as { data?: AppData };
  const raw = envelope.data ?? payload as AppData;
  const settings = { ...raw.settings, smsSender: state.status === "reverted"
    ? spendDataFromDocument(restored).settings.smsSender : state.sender };
  const updatedAt = now.toISOString();
  const data = { ...raw, settings, bankSwitch: state, updatedAt };
  if (state.status === "reverted" && data.dailyBalances)
    data.dailyBalances = data.dailyBalances.filter(row => row.transactionId !== "bank-switch:" + state.id);
  return { updatedAt, data };
}

export function transitionBankSwitch(
  data: AppData, command: BankSwitchCommand, instant: Date, backups: Record<string, string>,
): BankSwitch | null {
  validate(command);
  const state = data.bankSwitch;
  const now = nowInTimeZone(undefined, instant);
  const entry = latestRevenue(data.revenue);
  if (command.action === "start" && state?.id === command.operationId) {
    if (state.cycleId !== command.cycleId || state.tdb !== command.tdb || state.fee !== command.fee ||
        state.opening !== command.opening || state.sender !== command.sender) return stale();
    return null;
  }
  if ((command.switchId ?? null) !== (state?.id ?? null)) return stale();
  if (state && command.action !== "start" && state.cycleId !== command.cycleId) return stale();
  if (command.action === "correct" && state?.correction?.id === command.operationId) {
    const saved = state.correction;
    if (saved.transfer !== command.transfer || saved.tdbHeld !== command.tdbHeld || saved.fee !== command.fee ||
        (saved.receiptMinute ?? null) !== (command.receiptMinute ?? null) || (command.sender ?? state.sender) !== state.sender)
      return stale();
    return null;
  }
  if ((command.action === "correct" || command.action === "confirm") &&
      (command.correctionId ?? null) !== (state?.correction?.id ?? null)) return stale();
  if (state && command.action === "confirm" && state.status === "completed" && command.available === state.available)
    return null;
  if (state && command.action === "undo" && state.status === "reverted") return null;
  if (command.action === "undo" && state) {
    if (state.status === "completed" && (entry?.id !== state.cycleId ||
        data.bankTransactions?.some(row => row.recordedAt >= state.startedAt)))
      return fail("Дараагийн гүйлгээ эсвэл шинэ мөчлөг бүртгэгдсэн тул автоматаар буцаах боломжгүй.");
    return { ...state, status: "reverted", revertedAt: instant.toISOString() };
  }
  const plan = survivalSnapshot(data.revenue, data.expenses, now, data);
  if (entry?.id !== command.cycleId || plan.status !== "active" || data.settings.currency !== "MNT")
    return fail("MNT-ийн идэвхтэй мөчлөгөө шалгана уу.");
  if (command.action === "start") {
    if (state && state.status !== "reverted") return stale();
    return {
      id: command.operationId, cycleId: command.cycleId, status: "pending",
      startedAt: instant.toISOString(), expiresAt: new Date(instant.getTime() + 24 * 3600_000).toISOString(),
      sender: command.sender, tdb: command.tdb, opening: command.opening, fee: command.fee,
      transfer: (cents(command.tdb) - cents(command.fee)) / 100, backups,
    };
  }
  if (state?.status !== "pending" || state.cycleId !== command.cycleId) return stale();
  if (command.action === "correct") {
    const window = receiptWindow(state, command);
    if (!window || window.start > instant.getTime() || (command.receiptMinute &&
        !belongsToCycle(entry, calendarDateInTimeZone(undefined, new Date(window.start)), new Date(window.start).toISOString())))
      return fail("Эхний SMS-ийн цагийг шалгана уу. Идэвхтэй мөчлөгт, шилжилтийг эхлүүлэхээс 24 цагийн өмнөөс хугацаа дуусах хүртэлх цагийг сонгоно уу.");
    const sender = command.sender ?? state.sender;
    if (!correctionMatches(state, command) || (state.incoming && sender !== state.sender))
      return fail("Зассан дүн, цаг эсвэл илгээгч өмнө нь хүлээн авсан SMS-тэй зөрж байна. Хоёр баримтаа шалгана уу.");
    if (!Number.isSafeInteger(cents(state.opening) + cents(command.transfer)))
      return fail("Шилжүүлсэн дүнг шалгана уу.");
    return { ...state, sender, correction: { id: command.operationId, transfer: command.transfer,
      ...(command.receiptMinute ? { receiptMinute: command.receiptMinute } : {}),
      tdbHeld: command.tdbHeld, fee: command.fee } };
  }
  if (command.action !== "confirm" || !state.incoming || !state.outgoing) return stale();
  if (command.available !== state.incoming.balance)
    return fail("Голомтын боломжит үлдэгдэл SMS-тэй таарахгүй байна. Гүйлгээг шалгана уу.");
  return {
    ...state, status: "completed", confirmedAt: instant.toISOString(), available: command.available,
    difference: (cents(command.available) - cents(state.opening) - cents(state.correction?.transfer ?? state.transfer)) / 100,
    budgetOffset: (cents(command.available) - cents(plan.remaining) - cents(plan.paydayKeep)) / 100,
  };
}

export async function changeBank(command: BankSwitchCommand) {
  validate(command);
  const original = await loadDocument(SPEND_BLOB_PATH);
  if (!original) return stale();
  const preview = transitionBankSwitch(spendDataFromDocument(original.payload), command, new Date(), {});
  if (!preview) return;
  const backups = command.action === "start" ? await backupFinancialData(original.payload) : preview.backups;
  const restored = command.action === "undo" || command.action === "correct"
    ? await verifiedBackup(backups[SPEND_BLOB_PATH]!) : undefined;
  await modifyDocument(SPEND_BLOB_PATH, async row => {
    if (!row) return stale();
    const now = new Date();
    const current = spendDataFromDocument(row.payload);
    const next = transitionBankSwitch(current, command, now, backups);
    if (!next) return { save: null, value: null };
    if (command.action === "start" && await hash(row.payload) !== backups[SPEND_BLOB_PATH]) return stale();
    return { save: { payload: switchPayload(row.payload, next, now, restored), updatedAt: now }, value: null };
  }, "system", command.operationId);
}

export async function bankSwitchReply(command: BankSwitchCommand) {
  try {
    await changeBank(command);
    return { ok: true as const, operationId: command.operationId };
  } catch (error) {
    return { ok: false as const, status: error instanceof ProtocolError ? error.status : 503,
      error: error instanceof ProtocolError ? error.code : "Хадгалалтыг баталгаажуулж чадсангүй. Төлөвөө шинэчилж шалгана уу." };
  }
}

export async function handleBankSwitch(request: Request) {
  const reply = (body: unknown, status: number) => Response.json(body, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (request.headers.has("origin")) return reply({ ok: false }, 401);
  const raw = await request.text();
  if (raw.length > 2048) return reply({ ok: false }, 413);
  let command;
  try { command = JSON.parse(raw); } catch { return reply({ ok: false }, 400); }
  const result = await bankSwitchReply(command);
  return reply(result, result.ok ? 200 : result.status);
}
