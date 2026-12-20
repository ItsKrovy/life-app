import {
  coordinatorEnabled, coordinatorRequest, documentsConfigured, readCoordinatedHead,
} from "@/lib/coordinator-client";
import { modifyDocument, type DocumentUpdate } from "@/lib/db/storage";
import { hash, LIFE_INBOX_DATA_PATH, ProtocolError, type Receipt } from "@/lib/storage-protocol";
import type {
  LifeInboxPage, SystemMessage, SystemMessageDraft, TrackingReminderPreferences,
} from "./types";
import { parseInboxQuery, validateMessageDraft } from "./validation.server";

const retentionMs = 180 * 24 * 60 * 60_000;
const historyLimit = 150;
const pageSize = 30;
const defaultReminder: TrackingReminderPreferences = { enabled: false, hours: 6 };

type InboxData = {
  version: 1;
  messages: SystemMessage[];
  reminder: TrackingReminderPreferences;
  initialPause?: { generation: string; observedAt: string };
};

function requireInboxStorage() {
  if (!coordinatorEnabled() || !documentsConfigured()) {
    throw new ProtocolError(503, "Life Inbox хадгалалт бэлэн биш байна.");
  }
}

function fromPayload(payload: unknown): InboxData {
  if (payload == null) return { version: 1, messages: [], reminder: defaultReminder };
  const { data } = payload as { data?: InboxData };
  if (data?.version !== 1 || !Array.isArray(data.messages) || typeof data.reminder?.enabled !== "boolean" ||
      !Number.isInteger(data.reminder.hours)) {
    throw new ProtocolError(503, "Life Inbox хадгалалтыг уншиж чадсангүй.");
  }
  return data;
}

export async function readInboxData(): Promise<InboxData> {
  requireInboxStorage();
  return fromPayload((await readCoordinatedHead(LIFE_INBOX_DATA_PATH))?.payload);
}

function activeHistory(messages: SystemMessage[], now: Date) {
  const cutoff = new Date(now.getTime() - retentionMs).toISOString();
  return messages.filter(message => message.createdAt >= cutoff);
}

function messageCursor(message: SystemMessage) {
  return `${message.createdAt}~${message.id}`;
}

export async function readLifeInbox(query: unknown, now = new Date()): Promise<LifeInboxPage> {
  const { messageModule, severity, cursor } = parseInboxQuery(query);
  const { messages, reminder } = await readInboxData();
  const retained = activeHistory(messages, now);
  const matching = retained.filter(message =>
    (!messageModule || message.module === messageModule) && (!severity || message.severity === severity) &&
    (!cursor || messageCursor(message) < cursor));
  const page = matching.slice(0, pageSize);
  return {
    version: 1,
    messages: page,
    modules: [...new Set(retained.map(message => message.module))].sort(),
    unreadCount: retained.filter(message => !message.readAt).length,
    ...(matching.length > pageSize && { nextCursor: messageCursor(page[page.length - 1]) }),
    reminder,
  };
}

export function editInbox<T>(
  now: Date,
  edit: (data: InboxData) => { next?: InboxData; value: T },
  operationId?: string,
) {
  requireInboxStorage();
  return modifyDocument(LIFE_INBOX_DATA_PATH, (row): DocumentUpdate<T> => {
    const current = fromPayload(row?.payload);
    const { next, value } = edit({ ...current, messages: activeHistory(current.messages, now) });
    return { value, save: next ? { payload: { updatedAt: now.toISOString(), data: next }, updatedAt: now } : null };
  }, "system", operationId);
}

/** Persist through the document coordinator. A stable operation or deduplication key makes producer retries safe. */
export async function createSystemMessage(
  draft: SystemMessageDraft,
  now = new Date(),
  mayCreate?: (inbox: InboxData) => boolean,
): Promise<SystemMessage | null> {
  const details = validateMessageDraft(draft, now);
  const key = details.deduplicationKey ?? details.operationId;
  const id = key
    ? (await hash(["life-inbox-message", details.module, details.type, key])).slice(0, 32)
    : crypto.randomUUID().replaceAll("-", "");
  const message: SystemMessage = { id, ...details, readAt: null };
  if (!activeHistory([message], now).length) return null;
  requireInboxStorage();

  async function acceptedMessage() {
    if (!key) return null;
    const { receipt } = await coordinatorRequest<{ receipt: Receipt | null }>(
      `/receipt?pathname=${encodeURIComponent(LIFE_INBOX_DATA_PATH)}&operationId=${id}`,
    );
    return receipt ? fromPayload(receipt.snapshot.payload).messages.find(item => item.id === id) ?? null : null;
  }

  const accepted = await acceptedMessage();
  if (accepted) return accepted;
  try {
    return await editInbox(now, data => {
      const previous = data.messages.find(item => item.id === id);
      if (previous) return { value: previous };
      if (mayCreate && !mayCreate(data)) return { value: null };
      const messages = [...data.messages, message].sort((a, b) => {
        const left = messageCursor(a);
        const right = messageCursor(b);
        return left > right ? -1 : left < right ? 1 : 0;
      }).slice(0, historyLimit);
      if (!messages.includes(message)) return { value: null };
      return { value: message, next: { ...data, messages } };
    }, id);
  } catch (error) {
    const replay = await acceptedMessage();
    if (replay) return replay;
    throw error;
  }
}

export async function findInboxMessage(id: string, now = new Date()) {
  const message = activeHistory((await readInboxData()).messages, now).find(item => item.id === id);
  if (!message) throw new ProtocolError(404, "Life Inbox мессеж олдсонгүй.");
  return message;
}

export function setInboxReadState(id: string, read: boolean, now = new Date()) {
  return editInbox(now, data => {
    const message = data.messages.find(item => item.id === id);
    if (!message) throw new ProtocolError(404, "Life Inbox мессеж олдсонгүй.");
    if (Boolean(message.readAt) === read) return { value: null };
    const readAt = read ? now.toISOString() : null;
    const messages = data.messages.map(item => item.id === id ? { ...item, readAt } : item);
    return { next: { ...data, messages }, value: null };
  });
}

export function saveInboxReminder(reminder: TrackingReminderPreferences, now = new Date()) {
  return editInbox(now, data => {
    if (data.reminder.enabled === reminder.enabled && data.reminder.hours === reminder.hours) return { value: null };
    return { next: { ...data, reminder }, value: null };
  });
}
