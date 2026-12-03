import { ProtocolError } from "@/lib/storage-protocol";
import {
  SYSTEM_MESSAGE_DESTINATIONS, SYSTEM_MESSAGE_SEVERITIES,
  TRACKING_REMINDER_MAX_HOURS, TRACKING_REMINDER_MIN_HOURS,
  type LifeInboxMutation, type LifeInboxQuery, type SystemMessage, type SystemMessageAction,
  type SystemMessageDestination, type SystemMessageDraft, type SystemMessageMetadata,
  type SystemMessageSeverity,
} from "./types";

const operationPattern = /^[\w-]{16,100}$/;
const idPattern = /^[\da-f]{32}$/;
const namePattern = /^[a-z][a-z0-9-]{0,47}$/;
const keyPattern = /^[a-zA-Z0-9_.:-]{1,160}$/;
const hasDisallowedControls = (value: string) => /\p{Cc}/u.test(value.replace(/[\n\t]/g, ""));
type MessageDetails = Omit<SystemMessage, "id" | "readAt">;

function invalid(message = "Life Inbox хүсэлт буруу байна."): never {
  throw new ProtocolError(400, message);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function keysAre(input: object, keys: readonly string[]) {
  return Object.keys(input).every(key => keys.includes(key));
}

function boundedText(value: unknown, length: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > length || hasDisallowedControls(value)) invalid();
  return value.trim();
}

export function isOperationId(value: unknown): value is string {
  return typeof value === "string" && operationPattern.test(value);
}

function isMessageId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

function isSeverity(value: unknown): value is SystemMessageSeverity {
  return SYSTEM_MESSAGE_SEVERITIES.some(severity => severity === value);
}

export function isCanonicalInstant(value: unknown): value is string {
  return typeof value === "string" && value.length === 24 && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

function messageAction(value: unknown): SystemMessageAction {
  const input = object(value);
  const label = boundedText(input.label, 80);
  if (input.id === "open-module" && keysAre(input, ["id", "label", "module"]) &&
      SYSTEM_MESSAGE_DESTINATIONS.some(module => module === input.module)) {
    return { id: "open-module", label, module: input.module as SystemMessageDestination };
  }
  if (input.id === "enable-tracking" && keysAre(input, ["id", "label"])) return { id: "enable-tracking", label };
  return invalid("Life Inbox үйлдэл зөвшөөрөгдөөгүй байна.");
}

export function validateMessageDraft(input: SystemMessageDraft, now: Date): MessageDetails {
  object(input);
  if (typeof input.type !== "string" || !namePattern.test(input.type) || typeof input.module !== "string" ||
      !namePattern.test(input.module) || !isSeverity(input.severity) ||
      (input.createdAt !== undefined && !isCanonicalInstant(input.createdAt)) ||
      (input.source !== undefined && (typeof input.source !== "string" || !namePattern.test(input.source))) ||
      (input.operationId !== undefined && !isOperationId(input.operationId)) ||
      (input.deduplicationKey !== undefined && (typeof input.deduplicationKey !== "string" || !keyPattern.test(input.deduplicationKey)))) invalid();
  const message: MessageDetails = {
    type: input.type,
    module: input.module,
    title: boundedText(input.title, 120),
    body: boundedText(input.body, 800),
    severity: input.severity,
    createdAt: input.createdAt ?? now.toISOString(),
  };
  if (input.source !== undefined) message.source = input.source;
  if (input.operationId !== undefined) message.operationId = input.operationId;
  if (input.deduplicationKey !== undefined) message.deduplicationKey = input.deduplicationKey;
  if (input.metadata !== undefined) {
    const metadata = object(input.metadata);
    if (Object.entries(metadata).some(([key, value]) => !keyPattern.test(key) ||
        !(value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) ||
          (typeof value === "string" && value.length <= 160 && !hasDisallowedControls(value))))) invalid();
    message.metadata = metadata as SystemMessageMetadata;
  }
  if (input.actions !== undefined) {
    if (!Array.isArray(input.actions) || input.actions.length > 2) invalid();
    const actions = input.actions.map(messageAction);
    if (new Set(actions.map(action => action.id)).size !== actions.length) invalid();
    if (actions.some(action => action.id === "enable-tracking") &&
        (input.module !== "spend" || !isOperationId(message.metadata?.pauseOperationId))) invalid();
    message.actions = actions;
  }
  if (new TextEncoder().encode(JSON.stringify(message)).byteLength > 3_500) {
    throw new ProtocolError(413, "Life Inbox мессеж хэт урт байна.");
  }
  return message;
}

export function parseInboxQuery(value: unknown): LifeInboxQuery {
  const input = object(value);
  const { messageModule, severity, cursor } = input;
  if (!keysAre(input, ["messageModule", "severity", "cursor"]) ||
      (messageModule !== undefined && (typeof messageModule !== "string" || !namePattern.test(messageModule))) ||
      (severity !== undefined && !isSeverity(severity))) invalid();
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor[24] !== "~" || !isCanonicalInstant(cursor.slice(0, 24)) ||
        !isMessageId(cursor.slice(25))) invalid();
  }
  return { messageModule, severity, cursor };
}

export function parseInboxMutation(value: unknown): LifeInboxMutation {
  const input = object(value);
  const { version, kind, enabled, hours, messageId, read, action, operationId } = input;
  if (version !== 1) invalid();
  if (kind === "read" && isMessageId(messageId) && typeof read === "boolean" &&
      keysAre(input, ["version", "kind", "messageId", "read"])) {
    return { version, kind, messageId, read };
  }
  if (kind === "action" && isMessageId(messageId) && action === "enable-tracking" &&
      typeof operationId === "string" && idPattern.test(operationId) &&
      keysAre(input, ["version", "kind", "messageId", "action", "operationId"])) {
    return { version, kind, messageId, action, operationId };
  }
  if (kind === "reminder" && typeof enabled === "boolean" && typeof hours === "number" && Number.isInteger(hours) &&
      hours >= TRACKING_REMINDER_MIN_HOURS && hours <= TRACKING_REMINDER_MAX_HOURS &&
      keysAre(input, ["version", "kind", "enabled", "hours"])) {
    return { version, kind, enabled, hours };
  }
  return invalid();
}
