import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Route } from "@/routes/api/kotlin";
import { createDefaultAppData, isTrackingEnabled, type AppSettings, type BankTransaction, type Expense } from "@/modules/spend/types";
import { createCycleArchive } from "@/modules/spend/lib/archive";
import { SPEND_BLOB_PATH, spendDataFromDocument } from "@/modules/spend/lib/spend-blob";
import { stampTrackingState, trackingStateFromPayload } from "@/modules/spend/lib/tracking-state";
import { subscriptionsFromPayload } from "@/modules/subscriptions/lib/blob";
import { hourlyForecasts } from "@/modules/subscriptions/lib/calc";
import { exchangeRateService } from "@/lib/fx/repository";
import { createDefaultSubscriptionsData, type Bill } from "@/modules/subscriptions/lib/types";
import { normalizeElectricityData } from "@/modules/electricity/lib/types";
import { hash, matches, ELECTRICITY_DATA_PATH, QUICK_COMMAND_DATA_PATH,
  type Commit, type JsonValue, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { calendarDateInTimeZone } from "@/lib/timezone";
import { commitCoordinated } from "@/lib/coordinator-client";
import { enableTrackingFromInbox, parseQuickCommandSubmission } from "./engine.server";
import { resolveExpenseCategory } from "./expense.server";
import { parseCommand } from "./registry.server";
import { trackingChangeFromSnapshot } from "./tracking.server";
import type { QuickCommandCatalog, QuickCommandReply } from "./types";

const id = () => crypto.randomUUID().replaceAll("-", "");
const operation = (command: string, submittedAt = new Date().toISOString()) => ({
  version: 1, operationId: id(), source: "android-notification", command, submittedAt, timezone: "Asia/Ulaanbaatar",
});
const url = "https://life.test/api/kotlin?module=quick-command";
const environment = { DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.test",
  COORDINATOR_SECRET: "coordinator-test", MOBILE_SECRET: "mobile-test" };

function setEnvironment(t: TestContext, values: Record<string, string>) {
  const originals = Object.entries(values).map(([key, value]) => {
    const previous = process.env[key];
    process.env[key] = value;
    return [key, previous] as const;
  });
  t.after(() => {
    for (const [key, value] of originals) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

const handlers = Route.options.server?.handlers as unknown as
  Record<"GET" | "POST", (context: { request: Request }) => Promise<Response>>;

function send(body: unknown, auth = environment.MOBILE_SECRET, headers?: HeadersInit) {
  const allHeaders = new Headers(headers);
  if (auth) allHeaders.set("x-mobile-secret", auth);
  return handlers.POST({ request: new Request(url, { method: "POST", headers: allHeaders, body: JSON.stringify(body) }) });
}

function get() {
  return handlers.GET({ request: new Request(url, { headers: { "x-mobile-secret": environment.MOBILE_SECRET } }) });
}

async function reply(response: Response, status: number) {
  assert.equal(response.status, status);
  return response.json() as Promise<QuickCommandReply>;
}

function setupCoordinator(t: TestContext) {
  setEnvironment(t, environment);
  const heads = new Map<string, Snapshot>();
  const receipts = new Map<string, Receipt>();
  const commits: Snapshot[] = [];
  const now = new Date().toISOString();
  const data = createDefaultAppData();
  data.settings = { currency: "USD", categories: [{
    id: "groceries", label: "Grocery Store", emoji: "🧺", color: "#f97316", quickCommandAliases: ["market"],
  }] };
  heads.set(SPEND_BLOB_PATH, {
    pathname: SPEND_BLOB_PATH, hash: "fixture", generation: "fixture-spend", revision: 1,
    operationId: id(), updatedAt: now, deleted: false,
    payload: JSON.parse(JSON.stringify({ data: { ...data, legacyExtra: { preserve: true } }, updatedAt: now, migration: 1 })),
  });

  let disconnect: (commit: Commit) => boolean = () => false;
  let before: (commit: Commit, head?: Snapshot) => void = () => {};
  let offline = false;
  t.mock.method(globalThis, "fetch", async (input: URL, init?: RequestInit) => {
    assert.equal(input.origin, environment.COORDINATOR_URL);
    if (offline) throw new TypeError("Coordinator unavailable");
    const pathname = input.searchParams.get("pathname")!;
    if (input.pathname === "/document") return Response.json({ snapshot: heads.get(pathname) ?? null });
    if (input.pathname === "/receipt") {
      return Response.json({ receipt: receipts.get(`${pathname}:${input.searchParams.get("operationId")}`) ?? null });
    }
    assert.equal(input.pathname, "/commit");
    const c = JSON.parse(init?.body as string) as Commit;
    before(c, heads.get(c.pathname));
    const key = `${c.pathname}:${c.operationId}`;
    const requestHash = await hash(c);
    const accepted = receipts.get(key);
    if (accepted) return accepted.requestHash === requestHash ? Response.json({ snapshot: accepted.snapshot })
      : Response.json({ error: "operation_reused" }, { status: 409 });
    const head = heads.get(c.pathname) ?? null;
    if (!matches(head, c.expected)) return Response.json({ error: "revision_conflict" }, { status: 409 });
    const payload = c.pathname === SPEND_BLOB_PATH ? stampTrackingState(c.payload, head?.payload, {
      operationId: c.operationId, effectiveAt: c.updatedAt,
    }) : c.payload;
    const snapshot: Snapshot = {
      pathname: c.pathname, hash: "fixture", generation: head?.generation ?? `fixture-${c.pathname}`,
      revision: (head?.revision ?? 0) + 1, operationId: c.operationId, updatedAt: c.updatedAt,
      deleted: c.deleted, payload: payload as JsonValue,
    };
    // No awaits after the CAS until the accepted head and receipt are both installed.
    heads.set(c.pathname, snapshot);
    receipts.set(key, { requestHash, snapshot });
    commits.push(snapshot);
    if (disconnect(c)) {
      offline = true;
      throw new TypeError("Response lost after command committed");
    }
    return Response.json({ snapshot });
  });
  return { heads, commits,
    disconnectOn: (when: (commit: Commit) => boolean) => { disconnect = when; },
    reconnect: () => { offline = false; disconnect = () => false; },
    beforeCommit: (work: (commit: Commit, head?: Snapshot) => void) => { before = work; },
  };
}

test("registry recognizes numeric codes, aliases, optional separators and whole names", () => {
  for (const command of ["00 - 12500 food", "00 12500 food", "00-12500 food", "EXPENSE 12500 food", "ExPeNsE\t12500 food"]) {
    const parsed = parseCommand(command);
    assert.equal(parsed?.definition.code, "00");
    assert.equal(parsed?.args, "12500 food");
  }
  assert.equal(parseCommand("00 -12500 food")?.args, "-12500 food");
  assert.equal(parseCommand("enable \t EXPENSE")?.definition.code, "11");
  assert.equal(parseCommand("disable expense")?.args, "");
  assert.equal(parseCommand("fast start 16"), null);
  assert.equal(parseCommand("08 Starlink")?.args, "Starlink");
  assert.equal(parseCommand("BILL Starlink")?.definition.code, "08");
  assert.equal(parseCommand("expenses 12500 food"), null);
  assert.equal(parseCommand("000 12500 food"), null);
  assert.equal(parseCommand("commands")?.definition.code, "99");
});

test("category labels, aliases and IDs resolve deterministically with the original note", () => {
  const settings: AppSettings = { currency: "MNT", categories: [
    { id: "dessert", label: "Ice Cream", emoji: "🍨", color: "#123456", quickCommandAliases: ["scoops"] },
    { id: "juice", label: "Juice", emoji: "🧃", color: "#123456", quickCommandAliases: ["ice"] },
  ] };
  const match = resolveExpenseCategory(settings, "ICE   Cream  a  note\nfor later");
  assert.equal(match.category.id, "dessert");
  assert.equal(match.note, "a  note\nfor later");
  assert.equal(resolveExpenseCategory(settings, '"ICE CREAM" For Dad').note, "For Dad");
  assert.equal(resolveExpenseCategory(settings, "scoops").category.id, "dessert");
  assert.equal(resolveExpenseCategory(settings, "DESSERT").category.id, "dessert");
  assert.equal(resolveExpenseCategory(settings, "ХООЛ, УНДАА").category.id, "food");
  assert.throws(() => resolveExpenseCategory(settings, "no match"), /олдсонгүй/);
  settings.categories![1].quickCommandAliases = ["scoops", "dessert"];
  assert.throws(() => resolveExpenseCategory(settings, "scoops"), /давхцаж/);
  assert.equal(resolveExpenseCategory(settings, "dessert").category.id, "dessert");
});

test("mobile route applies auth, capability checks and command envelope validation", async t => {
  setEnvironment(t, { ...environment, DOCUMENT_STORAGE: "legacy" });
  assert.equal((await send(operation("00 1 food"), "")).status, 401);
  assert.equal((await send(operation("00 1 food"), "incorrect")).status, 401);
  assert.equal((await send(operation("help"), environment.MOBILE_SECRET, { origin: "https://life.test" })).status, 401);
  assert.equal((await send(operation("00 1 food"))).status, 503);
  const help = await reply(await send(operation("help")), 200);
  assert.equal(help.message, "99 help");
  assert.equal((await send(operation("02 500000 salary"))).status, 422);
  assert.equal((await send(operation("enable; another"))).status, 400);
  assert.equal((await send(operation("help extra"))).status, 400);
  assert.equal((await send(operation("x".repeat(9000)))).status, 413);
  assert.throws(() => parseQuickCommandSubmission({ ...operation("help"), timezone: "bad/zone" }));
  assert.throws(() => parseQuickCommandSubmission({ ...operation("help"), source: "web-inbox" }));
  assert.throws(() => parseQuickCommandSubmission(operation("help", "2026-02-30T16:00:00Z")));
  assert.equal((await send(operation("help", new Date(Date.now() - 31 * 86_400_000).toISOString()))).status, 400);
  const catalog = await (await get()).json() as QuickCommandCatalog;
  assert.equal(catalog.available, false);
  assert.deepEqual(catalog.commands.filter(command => command.available).map(command => command.code), ["99"]);
});

test("coordinated expenses use submission day, keep SMS receipts and replay a lost response", async t => {
  const { heads, commits, beforeCommit, disconnectOn, reconnect } = setupCoordinator(t);
  const submitted = new Date(Date.now() - 2 * 86_400_000);
  submitted.setUTCHours(17, 5, 0, 0);
  const expectedDay = calendarDateInTimeZone("Asia/Ulaanbaatar", submitted);
  assert.notEqual(expectedDay, submitted.toISOString().slice(0, 10));
  const command = operation(" 00 - 12500.53 MARKET   Lunch  note ", submitted.toISOString());
  const bank: BankTransaction = {
    id: "bank", direction: "expense", amount: 12500.53, balance: 1000,
    date: expectedDay, occurredAt: submitted.toISOString(), recordedAt: submitted.toISOString(), note: "SMS receipt", sequence: 0,
  };
  let competingSms = true;
  beforeCommit((c, head) => {
    if (!competingSms || c.pathname !== SPEND_BLOB_PATH || !head) return;
    competingSms = false;
    const payload = head.payload as { data: Record<string, unknown> };
    heads.set(SPEND_BLOB_PATH, { ...head, revision: head.revision + 1,
      payload: { ...payload, data: { ...payload.data, bankTransactions: [bank] } } as unknown as JsonValue });
  });
  disconnectOn(c => c.pathname === SPEND_BLOB_PATH && c.operationId === command.operationId);
  await reply(await send(command), 503);
  reconnect();
  const accepted = await reply(await send(command), 200);
  assert.equal(accepted.code, "00");
  assert.match(accepted.message, /12,500\.53.*Grocery Store/);
  assert.deepEqual(accepted.data, { amount: 12500.53, category: "groceries", currency: "USD", date: expectedDay });
  assert.deepEqual(await reply(await send(command), 200), accepted);
  assert.equal((await send({ ...command, command: "meter 15.3" })).status, 409);
  await reply(await send(operation("00 12500.53 groceries", submitted.toISOString())), 200);
  await reply(await send(operation("00 -1 food")), 400);
  await reply(await send(operation("00 1.234 food")), 400);
  await reply(await send(operation("00 1 absent")), 409);
  const spendSnapshot = heads.get(SPEND_BLOB_PATH)!;
  const spend = spendDataFromDocument(spendSnapshot.payload);
  assert.deepEqual(spend.bankTransactions, [bank]);
  assert.equal(spend.expenses.length, 2);
  assert.equal(spend.expenses[1].note, "Lunch  note");
  assert.equal(spend.expenses[1].date, expectedDay);
  assert.equal(commits.filter(c => c.operationId === command.operationId).length, 1);
  const catalog = await (await get()).json() as QuickCommandCatalog;
  assert.equal(catalog.history.find(row => row.operationId === command.operationId)?.command, "00 expense");
  assert.doesNotMatch(JSON.stringify(heads.get(QUICK_COMMAND_DATA_PATH)), /Lunch/);
  assert.ok(catalog.history.some(row => row.status === "rejected"));
});

const billsPath = "subscriptions/data.json";

function setupBill(t: TestContext) {
  const coordinator = setupCoordinator(t);
  const { heads } = coordinator;
  const submitted = new Date();
  const dateAt = (days: number) => calendarDateInTimeZone("Asia/Ulaanbaatar", new Date(+submitted + days * 86_400_000));
  const command = operation("08 Starlink", submitted.toISOString());
  const bill: Bill = { id: "starlink", name: "Starlink", amount: 118_000, currency: "MNT", category: "Internet & phone",
    frequency: "monthly", nextDue: dateAt(1), anchorDay: Number(dateAt(1).slice(8)), paused: false, autopay: true,
    notes: "", essential: true, discount: { percent: 20, startsOn: dateAt(-20), endsOn: dateAt(20) } };
  const expense: Expense = { id: "debit", amount: 94_400, date: dateAt(0), createdAt: command.submittedAt,
    category: "other", note: "CARD PURCHASE", smsKey: "receipt" };
  const bank: BankTransaction = { id: expense.smsKey!, direction: "expense", amount: expense.amount, balance: 100_000,
    date: expense.date, occurredAt: expense.createdAt, recordedAt: expense.createdAt, sequence: 0, note: expense.note };
  const spend = { ...createDefaultAppData(), expenses: [expense], bankTransactions: [bank] };
  const spendHead = heads.get(SPEND_BLOB_PATH)!;
  function setSpend(data = spend) {
    heads.set(SPEND_BLOB_PATH, { ...spendHead, payload: JSON.parse(JSON.stringify({ data })) });
  }
  function setBills(bills = [bill]) {
    const data = { ...createDefaultSubscriptionsData(), bills };
    heads.set(billsPath, { ...spendHead, pathname: billsPath, generation: "bills", payload: JSON.parse(JSON.stringify({ data })) });
  }
  setSpend();
  setBills();
  return { ...coordinator, command, bill, expense, spend, dateAt, setSpend, setBills };
}

test("08 Starlink links the discounted bill to its existing expense and replays a lost response", async t => {
  const { command, bill, expense, spend, heads, commits, disconnectOn, reconnect } = setupBill(t);
  const catalog = await (await get()).json() as QuickCommandCatalog;
  assert.equal(catalog.commands.find(row => row.code === "08")?.available, true);
  assert.match((await reply(await send(operation("help")), 200)).message, /08 bill/);
  disconnectOn(commit => commit.pathname === SPEND_BLOB_PATH && commit.operationId === command.operationId);
  await reply(await send(command), 503);
  reconnect();

  const accepted = await reply(await send(command), 200);
  assert.match(accepted.message, /Starlink.*94,400/);
  assert.deepEqual(accepted.data, { billId: bill.id, amount: expense.amount, currency: "MNT", date: expense.date, dueDate: bill.nextDue });
  assert.deepEqual(await reply(await send(command), 200), accepted);
  await reply(await send(operation("bill STARLINK")), 409);

  const paid = subscriptionsFromPayload(heads.get(billsPath)!.payload);
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.payments[0].paidOn, expense.date);
  assert.equal(paid.payments[0].amount, expense.amount);
  assert.equal(paid.bills[0].nextDue, paid.payments[0].nextDue);
  const linked = spendDataFromDocument(heads.get(SPEND_BLOB_PATH)!.payload);
  assert.equal(linked.expenses.length, 1);
  assert.equal(linked.expenses[0].billOccurrenceId, paid.payments[0].occurrenceId);
  assert.equal(linked.expenses[0].kind, "reserved");
  assert.deepEqual(linked.bankTransactions, spend.bankTransactions);
  assert.equal(commits.filter(commit => commit.pathname === SPEND_BLOB_PATH).length, 1);
});

test("08 links the recent hourly debit after the balance was updated and rejects ambiguous or stale debits", async t => {
  const { bill, expense, spend, command, setSpend, setBills, dateAt, heads } = setupBill(t);
  const hourly: Bill = { ...bill, frequency: "hourly", amount: expense.amount, essential: false,
    hourlyCredit: { observedAt: command.submittedAt, rate: "1", threshold: "10", balance: "310" } };
  setBills([hourly]);
  setSpend({ ...spend, expenses: [expense, { ...expense, id: "another", smsKey: undefined }] });
  await reply(await send(operation("08 Starlink")), 409);
  setSpend({ ...spend, expenses: [{ ...expense, date: dateAt(-4) }] });
  await reply(await send(operation("08 Starlink")), 409);
  setSpend();
  const accepted = await reply(await send(command), 200);
  assert.deepEqual(await reply(await send(command), 200), accepted);
  await reply(await send(operation("bill STARLINK")), 409);
  const data = subscriptionsFromPayload(heads.get(billsPath)!.payload);
  const linked = spendDataFromDocument(heads.get(SPEND_BLOB_PATH)!.payload);
  assert.equal(data.payments.length, 1);
  assert.equal(data.payments[0].paidOn, expense.date);
  assert.deepEqual(data.bills[0].hourlyCredit, hourly.hourlyCredit);
  assert.equal(hourlyForecasts(data).length, 1);
  assert.equal(linked.expenses.length, 1);
  assert.equal(linked.expenses[0].billOccurrenceId, data.payments[0].occurrenceId);
  assert.equal(linked.expenses[0].kind, "spend");
  assert.deepEqual(linked.bankTransactions, spend.bankTransactions);
});

test("bill uses the saved submission-day exchange rate for an hourly refill", async t => {
  const { bill, expense, setBills, command, heads } = setupBill(t);
  setBills([{ ...bill, frequency: "hourly", amount: 25, currency: "USD",
    hourlyCredit: { observedAt: new Date(Date.now() - 86400000).toISOString(), balance: "1", threshold: "1", rate: "0.5" } }]);
  t.mock.method(exchangeRateService, "getRate", async (from: string, to: string, date: string) => {
    assert.deepEqual([from, to, date], ["USD", "MNT", expense.date]);
    return { baseCurrency: from, quoteCurrency: to, rate: "3776", rateDate: date, provider: "tdb", rateType: "non_cash_sell" };
  });
  await reply(await send({ ...command, command: "bill Starlink" }), 200);
  const paid = subscriptionsFromPayload(heads.get(billsPath)!.payload);
  assert.equal(paid.payments[0].conversion?.originalAmount, 25);
  assert.equal(paid.payments[0].amount, expense.amount);
  assert.equal(hourlyForecasts(paid).length, 1);
  assert.deepEqual(paid.payments[0].hourlyExpense?.refill, { amount: "25", currency: "USD" });
  assert.equal(spendDataFromDocument(heads.get(SPEND_BLOB_PATH)!.payload).expenses[0].kind, "reserved");
});

test("bill rejects ambiguous and ineligible matches and can link an archived expense", async t => {
  const { bill, expense, spend, dateAt, setSpend, setBills, heads, commits } = setupBill(t);
  await reply(await send(operation("08")), 400);
  setBills([bill, { ...bill, id: "other-bill", name: "STARLINK" }]);
  await reply(await send(operation("08 Starlink")), 409);
  setBills();
  setSpend({ ...spend, expenses: [expense, { ...expense, id: "another", smsKey: undefined }] });
  await reply(await send(operation("08 Starlink")), 409);
  const excluded = [
    { ...expense, id: "future", date: dateAt(1) },
    { ...expense, id: "stale", date: dateAt(-31) },
    { ...expense, id: "refunded", refundedAt: expense.createdAt },
    { ...expense, id: "base-price", amount: bill.amount },
  ];
  setSpend({ ...spend, expenses: excluded });
  await reply(await send(operation("08 Starlink")), 409);
  assert.equal(commits.filter(commit => commit.pathname === SPEND_BLOB_PATH || commit.pathname === billsPath).length, 0);

  setSpend({ ...spend, expenses: [], archives: [createCycleArchive(spend)] });
  await reply(await send(operation("bill STARLINK")), 200);
  const linked = spendDataFromDocument(heads.get(SPEND_BLOB_PATH)!.payload);
  assert.equal(linked.expenses.length, 0);
  assert.equal(linked.archives[0].expenses[0].billId, bill.id);
});

test("meter commands select the dated series, fence concurrent writes, and preserve monotonic history", async t => {
  const { heads } = setupCoordinator(t);
  const dayAt = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString();
  const updatedAt = dayAt(10);
  const baselineDate = calendarDateInTimeZone("Asia/Ulaanbaatar", new Date(updatedAt));
  heads.set(ELECTRICITY_DATA_PATH, {
    pathname: ELECTRICITY_DATA_PATH, hash: "fixture", generation: "meter", revision: 1,
    operationId: id(), updatedAt, deleted: false,
    payload: { updatedAt, data: { version: 1, updatedAt, series: [
      { id: "existing", readings: [{ id: "first", date: baselineDate, kwh: 5 }] },
    ] } },
  });
  const first = operation("01 - 10", dayAt(9));
  const last = operation("meter 20", dayAt(7));
  await reply(await send(first), 200);
  await reply(await send(last), 200);
  const [one, two] = await Promise.all([
    send(operation("meter 15.3", dayAt(8))), send(operation("01 16", dayAt(8))),
  ]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  await reply(await send(first), 200);
  await reply(await send(operation("01 9", dayAt(6))), 409);
  await reply(await send(operation("01 25", dayAt(10))), 409);
  await reply(await send(operation("01 -2")), 400);
  await reply(await send(operation("01 12 13")), 400);
  const meter = normalizeElectricityData((heads.get(ELECTRICITY_DATA_PATH)!.payload as { data: unknown }).data);
  assert.equal(meter.series.length, 1);
  assert.equal(meter.series[0].readings.length, 4);
  assert.equal(meter.series[0].readings.at(-1)?.kwh, 20);
});

test("an unconfigured meter requires setup in Electricity and keeps the rejection replayable", async t => {
  const { heads } = setupCoordinator(t);
  const command = operation("01 15.3");
  const rejected = await reply(await send(command), 409);
  assert.match(rejected.message, /Эхний заалтыг Цахилгаан/);
  const head = heads.get(ELECTRICITY_DATA_PATH)!;
  const empty = normalizeElectricityData((head.payload as { data: unknown }).data);
  assert.deepEqual(empty.series, []);

  const updatedAt = new Date().toISOString();
  const date = calendarDateInTimeZone("Asia/Ulaanbaatar", new Date(Date.now() - 86_400_000));
  await commitCoordinated({
    pathname: ELECTRICITY_DATA_PATH, expected: { generation: head.generation, revision: head.revision },
    operationId: id(), updatedAt, deleted: false, source: "ui",
    payload: { updatedAt, data: { ...empty, updatedAt, series: [{ id: "configured", readings: [{ id: "first", date, kwh: 5 }] }] } },
  });
  assert.deepEqual(await reply(await send(command), 409), rejected);
  await reply(await send(operation("01 15.3")), 200);
  const meter = normalizeElectricityData((heads.get(ELECTRICITY_DATA_PATH)?.payload as { data: unknown }).data);
  assert.deepEqual(meter.series.map(series => series.readings.map(reading => reading.kwh)), [[5, 15.3]]);
});

test("meter uses the existing series covering the local date after a replacement", async t => {
  const { heads } = setupCoordinator(t);
  const dayAt = (offset: number) => new Date(Date.now() - offset * 86_400_000);
  const dateAt = (offset: number) => calendarDateInTimeZone("Asia/Ulaanbaatar", dayAt(offset));
  const start = dateAt(9);
  const replacement = dateAt(7);
  const updatedAt = dayAt(6).toISOString();
  heads.set(ELECTRICITY_DATA_PATH, {
    pathname: ELECTRICITY_DATA_PATH, hash: "fixture", generation: "meter", revision: 1,
    operationId: id(), updatedAt, deleted: false,
    payload: { updatedAt, data: { version: 1, updatedAt, series: [
      { id: "old", readings: [{ id: "before", date: start, kwh: 90 }] },
      { id: "new", readings: [{ id: "after", date: replacement, kwh: 10 }] },
    ] } },
  });
  await reply(await send(operation("meter 99", dayAt(8).toISOString())), 200);
  await reply(await send(operation("meter 11", dayAt(6).toISOString())), 200);
  const meter = normalizeElectricityData((heads.get(ELECTRICITY_DATA_PATH)!.payload as { data: unknown }).data);
  assert.deepEqual(meter.series.map(series => series.readings.map(reading => reading.kwh)), [[90, 99], [10, 11]]);
});

test("retired commands are absent from the catalog and cannot write their documents", async t => {
  const { commits } = setupCoordinator(t);
  const catalog = await (await get()).json() as QuickCommandCatalog;
  assert.equal(catalog.commands.some(command => ["05", "06", "07", "09", "10"].includes(command.code)), false);
  for (const command of ["05 start", "fast end", "07 test", "note test", "movie test", "10 85", "grade 17/20"]) {
    await reply(await send(operation(command)), 400);
  }
  assert.equal(commits.some(commit => /^(korean|notes|movies|fasting)\//.test(commit.pathname)), false);
});

test("desired tracking state is replayable after later transitions and Inbox actions are tied to the pause", async t => {
  const { heads, commits, disconnectOn, reconnect } = setupCoordinator(t);
  const disable = operation("DISABLE Expense");
  disconnectOn(c => c.pathname === SPEND_BLOB_PATH && c.operationId === disable.operationId);
  await reply(await send(disable), 503);
  reconnect();
  const off = await reply(await send(disable), 200);
  assert.deepEqual(off.data, { previousEnabled: true, enabled: false, changed: true });
  const unchanged = await reply(await send(operation("12")), 200);
  assert.deepEqual(unchanged.data, { previousEnabled: false, enabled: false, changed: false });
  await reply(await send(operation("00 12500 food")), 409);
  const enabled = await enableTrackingFromInbox(id(), "android-inbox", disable.operationId);
  assert.equal(enabled.status, 200);
  assert.equal((await enableTrackingFromInbox(enabled.reply.operationId!, "android-inbox", disable.operationId)).status, 200);
  const newPause = operation("12");
  await reply(await send(newPause), 200);
  assert.equal((await enableTrackingFromInbox(id(), "web-inbox", disable.operationId)).status, 409);
  assert.deepEqual(await reply(await send(disable), 200), off);
  const current = heads.get(SPEND_BLOB_PATH)!;
  assert.equal(isTrackingEnabled(spendDataFromDocument(current.payload).settings), false);
  assert.equal(trackingStateFromPayload(current.payload)?.operationId, newPause.operationId);
  const effects = commits.map(trackingChangeFromSnapshot).filter(Boolean);
  assert.deepEqual(effects.map(change => [change?.source, change?.previousEnabled, change?.enabled]), [
    ["android-notification", true, false], ["android-inbox", false, true], ["android-notification", true, false],
  ]);
});
