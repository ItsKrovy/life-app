import type { LifeInboxPage, LifeInboxQuery, SystemMessage, TrackingReminderPreferences } from "./types";

const retentionMs = 180 * 24 * 60 * 60_000;
const pageSize = 30;
export const defaultReminder: TrackingReminderPreferences = { enabled: false, hours: 6 };

export function activeHistory(messages: SystemMessage[], now: Date) {
  const cutoff = new Date(now.getTime() - retentionMs).toISOString();
  return messages.filter(message => message.createdAt >= cutoff);
}

export function messageCursor(message: SystemMessage) {
  return `${message.createdAt}~${message.id}`;
}

export function inboxPage({ messages, reminder }: { messages: SystemMessage[]; reminder: TrackingReminderPreferences },
  { messageModule, severity, cursor }: LifeInboxQuery, now: Date): LifeInboxPage {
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
