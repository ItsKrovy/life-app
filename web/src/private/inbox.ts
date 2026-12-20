import type { LifeInboxMutation, LifeInboxQuery, SystemMessage, TrackingReminderPreferences } from "../modules/life-inbox/lib/types";
import { defaultReminder, inboxPage } from "../modules/life-inbox/lib/inbox-view";
import type { QuickCommandCatalog, QuickCommandHistory } from "../lib/quick-command/types";
import { createModuleStore, privateDocument } from "./store";

type Inbox = { version: number; messages: SystemMessage[]; reminder: TrackingReminderPreferences };
const store = createModuleStore<Inbox>({
  id: "life-inbox", blobPath: "life-inbox/data.json", localKey: "",
  defaultValue: () => ({ version: 1, messages: [], reminder: defaultReminder }),
  normalize(raw) {
    const data = raw as Inbox;
    if (data?.version !== 1 || !Array.isArray(data.messages) || typeof data.reminder?.enabled !== "boolean")
      throw new Error("invalid_shadow");
    return data;
  },
});

export async function getLifeInbox({ data }: { data: LifeInboxQuery }) {
  return inboxPage(store.get(), data, new Date());
}

export async function updateLifeInbox({ data }: { data: LifeInboxMutation }) {
  if (data.kind !== "read") return { version: 1, ok: false, message: "Энэ үйлдэлд серверийн боловсруулалт шаардлагатай." };
  const readAt = data.read ? new Date().toISOString() : null;
  store.set(current => ({ ...current, messages: current.messages.map(message =>
    message.id === data.messageId ? { ...message, readAt } : message) }));
  return { version: 1, ok: true };
}

export async function getQuickCommandCatalog(): Promise<QuickCommandCatalog> {
  const entries: QuickCommandHistory[] = privateDocument("quick-command/data.json")?.entries ?? [];
  return { version: 1, available: false, commands: [],
    history: entries.filter(row => Date.parse(row.executedAt ?? row.submittedAt) >= Date.now() - 30 * 86_400_000) };
}
