export const SYSTEM_MESSAGE_SEVERITIES = ["info", "success", "warning", "critical"] as const;
export const SYSTEM_MESSAGE_DESTINATIONS = [
  "spend", "electricity", "subscriptions", "savings", "notes", "fasting",
  "movies", "status", "korean", "finance", "gaming", "ai",
] as const;

export type SystemMessageSeverity = typeof SYSTEM_MESSAGE_SEVERITIES[number];
export type SystemMessageDestination = typeof SYSTEM_MESSAGE_DESTINATIONS[number];
export type SystemMessageAction =
  | { id: "open-module"; label: string; module: SystemMessageDestination }
  | { id: "enable-tracking"; label: string };
export type SystemMessageMetadata = Record<string, string | number | boolean | null>;

export type SystemMessage = {
  id: string;
  type: string;
  module: string;
  title: string;
  body: string;
  severity: SystemMessageSeverity;
  createdAt: string;
  readAt: string | null;
  source?: string;
  operationId?: string;
  deduplicationKey?: string;
  actions?: SystemMessageAction[];
  metadata?: SystemMessageMetadata;
};

export type SystemMessageDraft = Omit<SystemMessage, "id" | "createdAt" | "readAt"> & {
  createdAt?: string;
};

export const TRACKING_REMINDER_MIN_HOURS = 1;
export const TRACKING_REMINDER_MAX_HOURS = 168;
export type TrackingReminderPreferences = { enabled: boolean; hours: number };

export type LifeInboxQuery = {
  messageModule?: string;
  severity?: SystemMessageSeverity;
  cursor?: string;
};

export type LifeInboxPage = {
  version: 1;
  messages: SystemMessage[];
  modules: string[];
  unreadCount: number;
  nextCursor?: string;
  reminder: TrackingReminderPreferences;
};

export type LifeInboxMutation = { version: 1 } & (
  | { kind: "read"; messageId: string; read: boolean }
  | { kind: "action"; messageId: string; action: "enable-tracking"; operationId: string }
  | { kind: "reminder"; enabled: boolean; hours: number }
);

export type LifeInboxReply = { version: 1; ok: boolean; message?: string };
