import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Pusher from "pusher";
import { deliverStorageEffects } from "@/lib/storage-effects";
import { hash, LIFE_INBOX_DATA_PATH, matches, type Commit, type Receipt, type Snapshot } from "@/lib/storage-protocol";
import { executeQuickCommand } from "@/lib/quick-command/engine.server";
import { stampTrackingState, trackingStateFromPayload } from "@/modules/spend/lib/tracking-state";
import { createDefaultAppData } from "@/modules/spend/types";
import { SPEND_BLOB_PATH, SPEND_LOGS_PATH } from "@/modules/spend/lib/paths";
import { Route } from "@/routes/api/kotlin";
import { handleLifeInboxMobile } from "./http.server";
import { createSystemMessage, readLifeInbox, saveInboxReminder, setInboxReadState } from "./inbox.server";
import { applyLifeInboxMutation } from "./mutations.server";
import { deliverTrackingReminder, queueTrackingReminder } from "./tracking.server";

const generation = "coordinator-test-generation";
const operationId = (n: number) => n.toString(16).padStart(32, "0");
const moduleUrl = new URL("https://life.example/api/kotlin?module=life-inbox");
const hour = 60 * 60_000;
const mobileSecret = "test-mobile-secret";
const mobileHandlers = Route.options.server?.handlers as unknown as
  Record<"GET" | "POST", (input: { request: Request }) => Promise<Response>>;

function useCoordinator(t: TestContext) {
  const keys = ["DOCUMENT_STORAGE", "COORDINATOR_URL", "COORDINATOR_SECRET", "MOBILE_SECRET", "PUSHER_APP_ID", "PUSHER_KEY", "PUSHER_SECRET", "PUSHER_CLUSTER"];
  const env = keys.map(key => [key, process.env[key]] as const);
  Object.assign(process.env, {
    DOCUMENT_STORAGE: "coordinator", COORDINATOR_URL: "https://coordinator.example", COORDINATOR_SECRET: "test",
    MOBILE_SECRET: mobileSecret,
    PUSHER_APP_ID: "1234", PUSHER_KEY: "test-key", PUSHER_SECRET: "test-secret", PUSHER_CLUSTER: "test",
  });
  t.after(() => env.forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }));
  const heads = new Map<string, Snapshot>();
  const receipts = new Map<string, Receipt>();
  const commits: Snapshot[] = [];
  let beforeSpendCommit: (() => Promise<unknown>) | undefined;
  function snapshotFor(commit: Commit) {
    const previous = heads.get(commit.pathname);
    const body = JSON.parse(JSON.stringify(commit.payload));
    const payload = commit.pathname === SPEND_BLOB_PATH && !commit.deleted
      ? stampTrackingState(body, previous?.payload, { operationId: commit.operationId, effectiveAt: commit.updatedAt })
      : body;
    const snapshot: Snapshot = {
      pathname: commit.pathname, generation, revision: (previous?.revision ?? 0) + 1, operationId: commit.operationId,
      payload, hash: "test-hash", updatedAt: commit.updatedAt, deleted: commit.deleted,
    };
    heads.set(commit.pathname, snapshot);
    commits.push(snapshot);
    return snapshot;
  }
  function seedMigratedSpendLogs() {
    return snapshotFor({ pathname: SPEND_LOGS_PATH, expected: null, operationId: operationId(99),
      updatedAt: new Date().toISOString(), deleted: true, payload: null });
  }
  t.mock.method(globalThis, "fetch", async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.hostname, "coordinator.example");
    const pathname = url.searchParams.get("pathname")!;
    if (url.pathname === "/document") return Response.json({ snapshot: heads.get(pathname) ?? null });
    if (url.pathname === "/receipt") {
      return Response.json({ receipt: receipts.get(`${pathname}:${url.searchParams.get("operationId")}`) ?? null });
    }
    assert.equal(url.pathname, "/commit");
    const commit = JSON.parse(String(init.body)) as Commit;
    const requestHash = await hash(commit);
    const key = `${commit.pathname}:${commit.operationId}`;
    const accepted = receipts.get(key);
    if (accepted) {
      return accepted.requestHash === requestHash
        ? Response.json({ snapshot: accepted.snapshot })
        : Response.json({ error: "operation_reused" }, { status: 409 });
    }
    if (commit.pathname === SPEND_BLOB_PATH && beforeSpendCommit) {
      const competing = beforeSpendCommit;
      beforeSpendCommit = undefined;
      await competing();
    }
    if (!matches(heads.get(commit.pathname) ?? null, commit.expected)) {
      return Response.json({ error: "revision_conflict" }, { status: 409 });
    }
    const snapshot = snapshotFor(commit);
    receipts.set(key, { requestHash, snapshot });
    return Response.json({ snapshot });
  });
  return {
    heads, commits, seedMigratedSpendLogs,
    competingSpendChange(change: () => Promise<unknown>) { beforeSpendCommit = change; },
    seedSpend(enabled: boolean, id: number, date: Date) {
      const data = createDefaultAppData();
      data.settings.trackingEnabled = enabled;
      const updatedAt = date.toISOString();
      return snapshotFor({ pathname: SPEND_BLOB_PATH, expected: null, operationId: operationId(id), updatedAt,
        deleted: false, payload: { updatedAt, data } });
    },
  };
}

test("persists, deduplicates, sorts, filters and paginates Inbox messages across clients", async t => {
  const coordinator = useCoordinator(t);
  const now = new Date();
  assert.deepEqual(await readLifeInbox({}), { version: 1, messages: [], modules: [], unreadCount: 0, reminder: { enabled: false, hours: 6 } });
  assert.equal(coordinator.commits.length, 0);
  const shared = { module: "spend", type: "warning", title: "Зарлага", body: "Анхаар", severity: "warning", deduplicationKey: "first" } as const;
  const [first, duplicate] = await Promise.all([
    createSystemMessage(shared, new Date(now.getTime() - hour)),
    createSystemMessage(shared, new Date(now.getTime() - hour / 2)),
  ]);
  assert(first);
  assert.deepEqual(duplicate, first);
  const older = { ...shared, title: "Expired", deduplicationKey: "archived", createdAt: new Date(now.getTime() - 181 * 24 * hour).toISOString() };
  assert.equal(await createSystemMessage(older, now), null);
  for (let number = 0; number < 34; number++) {
    await createSystemMessage({ module: "electricity", type: "reading-recorded", title: `Reading ${number}`, body: "kWh", severity: "success",
      operationId: operationId(number) }, new Date(now.getTime() + number));
  }
  await Promise.all([setInboxReadState(first.id, true), saveInboxReminder({ enabled: true, hours: 9 })]);
  const conflict = await handleLifeInboxMobile(new Request(moduleUrl, { headers: { origin: "https://other.example" } }));
  assert.equal(conflict.status, 401);
  const listResponse = await handleLifeInboxMobile(new Request(moduleUrl));
  assert.equal(listResponse.headers.get("cache-control"), "private, no-store");
  const head = await listResponse.json();
  assert.equal(head.messages.length, 30);
  assert.equal(head.messages[0].title, "Reading 33");
  assert.deepEqual(head.modules, ["electricity", "spend"]);
  assert.deepEqual(head.reminder, { enabled: true, hours: 9 });
  assert.equal(head.unreadCount, 34);
  const tail = await readLifeInbox({ cursor: head.nextCursor });
  assert.equal(tail.messages.length, 5);
  assert.equal(tail.nextCursor, undefined);
  assert(tail.messages.at(-1)?.readAt);
  const filtered = await readLifeInbox({ messageModule: "spend", severity: "warning" });
  assert.equal(filtered.messages[0].id, first.id);
  assert.equal(filtered.unreadCount, 34);
  assert.equal((await readLifeInbox({ messageModule: "spend", severity: "success" })).messages.length, 0);
  await setInboxReadState(first.id, false);
  const before = coordinator.commits.length;
  await setInboxReadState(first.id, false);
  await createSystemMessage(shared, now);
  assert.equal(coordinator.commits.length, before);
  assert.equal((await readLifeInbox({})).unreadCount, 35);
});

test("validates restricted actions, read state, filters, bounds and caller capabilities", async t => {
  useCoordinator(t);
  const draft = { module: "spend", type: "test-warning", title: "Account", body: "Tracking status", severity: "info" } as const;
  const send = (value: unknown, secret = mobileSecret) => mobileHandlers.POST({ request: new Request(moduleUrl, {
    method: "POST", body: JSON.stringify(value), headers: { "x-mobile-secret": secret },
  }) });
  const result = await createSystemMessage(draft);
  assert(result);
  assert.equal((await mobileHandlers.GET({ request: new Request(moduleUrl) })).status, 401);
  assert.equal((await send({ version: 1, kind: "read", messageId: result.id, read: true }, "wrong-secret")).status, 401);
  assert.equal((await readLifeInbox({})).unreadCount, 1);
  assert.equal((await send({ version: 1, kind: "action", messageId: result.id, action: "enable-tracking", operationId: operationId(1) })).status, 403);
  assert.equal((await send({ version: 1, kind: "action", messageId: result.id, action: "expense", operationId: operationId(1) })).status, 400);
  assert.equal((await send({ version: 1, kind: "read", messageId: result.id, read: "yes" })).status, 400);
  assert.equal((await send({ version: 1, kind: "reminder", enabled: true, hours: 0 })).status, 400);
  assert.equal((await send({ version: 1, kind: "reminder", enabled: true, hours: 3, url: "https://outside.example" })).status, 400);
  assert.equal((await send({ version: 1, kind: "read", messageId: result.id, read: true })).status, 200);
  assert.equal((await readLifeInbox({})).unreadCount, 0);
  assert.equal((await send("x".repeat(4096))).status, 413);
  assert.equal((await handleLifeInboxMobile(new Request(`${moduleUrl}&severity=unknown`))).status, 400);
  await assert.rejects(createSystemMessage({ ...draft, actions: [{ id: "enable-tracking", label: "Enable" }] }));
  await assert.rejects(createSystemMessage({ ...draft,
    actions: [{ id: "open-module", label: "Spend", module: "spend", url: "https://outside.example" } as never] }));
  await assert.rejects(createSystemMessage({ ...draft, metadata: { bad: ["unexpected"] as never } }));
  process.env.DOCUMENT_STORAGE = "legacy";
  assert.equal((await handleLifeInboxMobile(new Request(moduleUrl))).status, 503);
});

test("replays tracking effects exactly once and fences an old Enable action against a newer disable", async t => {
  const coordinator = useCoordinator(t);
  const pusher = t.mock.method(Pusher.prototype, "trigger", async () => {});
  const now = new Date();
  coordinator.seedMigratedSpendLogs();
  const initial = coordinator.seedSpend(true, 1, new Date(now.getTime() - 100));
  const run = (id: number, command: string) => executeQuickCommand({ version: 1, operationId: operationId(id), command,
    submittedAt: now.toISOString(), timezone: "Asia/Ulaanbaatar", source: "android-notification" });
  const disabled = await run(2, "disable");
  assert.equal(disabled.reply.ok, true);
  const disabledSnapshot = coordinator.heads.get(SPEND_BLOB_PATH)!;
  await deliverStorageEffects(disabledSnapshot, initial, "ui");
  await deliverStorageEffects(disabledSnapshot, initial, "ui");
  assert.equal((await run(3, "disable")).reply.data?.changed, false);
  const noop = coordinator.heads.get(SPEND_BLOB_PATH)!;
  assert.equal(trackingStateFromPayload(noop.payload)?.operationId, operationId(2));
  await deliverStorageEffects(noop, disabledSnapshot, "ui");
  const [alert] = (await readLifeInbox({})).messages;
  assert.equal(alert.metadata?.effectiveAt, disabledSnapshot.updatedAt);
  assert.equal(alert.metadata?.previousEnabled, true);
  assert.equal(alert.metadata?.enabled, false);
  assert.equal(alert.source, "android-notification");
  assert.deepEqual(alert.actions?.map(action => action.id), ["enable-tracking", "open-module"]);
  assert.equal((await readLifeInbox({})).messages.length, 1);

  const enable = { version: 1, kind: "action", action: "enable-tracking", messageId: alert.id, operationId: operationId(4) } as const;
  const enabled = await applyLifeInboxMutation(enable, "android-inbox");
  assert.equal(enabled.status, 200);
  const enabledSnapshot = coordinator.heads.get(SPEND_BLOB_PATH)!;
  await deliverStorageEffects(enabledSnapshot, disabledSnapshot, "ui");
  await deliverStorageEffects(enabledSnapshot, disabledSnapshot, "ui");
  assert.equal((await readLifeInbox({})).messages.length, 2);
  assert.equal((await readLifeInbox({})).messages[0].source, "android-inbox");
  await run(5, "disable");
  assert.equal((await applyLifeInboxMutation(enable, "android-inbox")).status, 200);
  const stale = await applyLifeInboxMutation({ ...enable, operationId: operationId(6) }, "android-inbox");
  assert.equal(stale.status, 409);
  assert.equal(trackingStateFromPayload(coordinator.heads.get(SPEND_BLOB_PATH)?.payload)?.operationId, operationId(5));

  const inboxSnapshot = coordinator.heads.get(LIFE_INBOX_DATA_PATH)!;
  assert(pusher.mock.calls.every(call => !JSON.stringify(call.arguments).includes(alert.title)));
  const down = t.mock.method(Pusher.prototype, "trigger", async () => { throw new Error("offline"); });
  const log = t.mock.method(console, "error", () => {});
  await assert.rejects(deliverStorageEffects(inboxSnapshot, null, "system"), /Notification pending/);
  assert.equal((await readLifeInbox({})).unreadCount, 2);
  down.mock.restore();
  log.mock.restore();
  await deliverStorageEffects(inboxSnapshot, null, "system");
  assert.deepEqual(pusher.mock.calls.at(-1)?.arguments, ["spend", "document-changed", {
    pathname: LIFE_INBOX_DATA_PATH, operationId: inboxSnapshot.operationId,
  }]);
});

test("queues one opt-in reminder per pause, skips stale delivery and handles a competing Enable", async t => {
  const coordinator = useCoordinator(t);
  const now = new Date();
  coordinator.seedSpend(false, 1, new Date(now.getTime() - 7 * hour));
  assert.equal(await queueTrackingReminder(now), "off");
  await saveInboxReminder({ enabled: true, hours: 8 });
  assert.equal(await queueTrackingReminder(now), "waiting");
  await saveInboxReminder({ enabled: true, hours: 6 });
  assert.equal(await queueTrackingReminder(now), "queued");
  const queued = coordinator.heads.get(SPEND_BLOB_PATH)!;
  await saveInboxReminder({ enabled: false, hours: 6 });
  await deliverTrackingReminder(queued, now);
  assert.equal((await readLifeInbox({})).messages.length, 0);
  await saveInboxReminder({ enabled: true, hours: 8 });
  await deliverTrackingReminder(queued, now);
  assert.equal((await readLifeInbox({})).messages.length, 0);
  assert.equal(await queueTrackingReminder(now), "waiting");
  const later = new Date(now.getTime() + hour);
  assert.equal(await queueTrackingReminder(later), "already-queued");
  await deliverTrackingReminder(queued, later);
  const { messages } = await readLifeInbox({});
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, "expense-tracking-reminder");
  assert.equal(messages[0].metadata?.hoursElapsed, 8);
  assert.equal(messages[0].metadata?.pauseOperationId, operationId(1));

  coordinator.seedSpend(true, 2, now);
  coordinator.seedSpend(false, 3, new Date(now.getTime() - 7 * hour));
  await saveInboxReminder({ enabled: true, hours: 6 });
  assert.equal(await queueTrackingReminder(now), "queued");
  const stale = coordinator.heads.get(SPEND_BLOB_PATH)!;
  coordinator.seedSpend(true, 4, now);
  await deliverTrackingReminder(stale);
  assert.equal((await readLifeInbox({})).messages.length, 1);

  coordinator.seedSpend(false, 5, new Date(now.getTime() - 7 * hour));
  coordinator.competingSpendChange(async () => coordinator.seedSpend(true, 6, now));
  assert.equal(await queueTrackingReminder(now), "tracking-enabled");
  assert.equal(coordinator.heads.get(SPEND_BLOB_PATH)?.operationId, operationId(6));
});

test("observes a pre-rollout pause conservatively and omits an unfenced enable action", async t => {
  const coordinator = useCoordinator(t);
  const now = new Date();
  const paused = coordinator.seedSpend(false, 1, new Date(now.getTime() - 20 * hour));
  delete (paused.payload as { lifeTrackingState?: unknown }).lifeTrackingState;
  await saveInboxReminder({ enabled: true, hours: 6 });
  assert.equal(await queueTrackingReminder(now), "observing-legacy-pause");
  assert.equal(await queueTrackingReminder(new Date(now.getTime() + 5 * hour)), "waiting");
  const later = new Date(now.getTime() + 6 * hour);
  assert.equal(await queueTrackingReminder(later), "queued");
  await deliverTrackingReminder(coordinator.heads.get(SPEND_BLOB_PATH)!, later);
  const [message] = (await readLifeInbox({}, later)).messages;
  assert.equal(message.metadata?.effectiveAt, now.toISOString());
  assert.deepEqual(message.actions?.map(action => action.id), ["open-module"]);
});
