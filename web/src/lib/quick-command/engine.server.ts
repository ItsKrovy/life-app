import { hash, ProtocolError } from "@/lib/storage-protocol";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { COMMAND_MAX_AGE_MS, readCommandHistory, writeCommandHistory } from "./history.server";
import { commandDefinitions, parseCommand, quickCommandStorageAvailable } from "./registry.server";
import type { QuickCommandCatalog, QuickCommandHistory, QuickCommandOutcome, QuickCommandSource } from "./types";

const COMMAND_LENGTH = 1200;
const MAX_FUTURE_MS = 5 * 60_000;
const validId = (id: unknown): id is string => typeof id === "string" && /^[\da-f]{32}$/.test(id);

type Submission = {
  operationId: string;
  command: string;
  submittedAt: string;
  timezone: string;
  source: QuickCommandSource;
  pauseOperationId?: string;
};

const unavailable = () => new ProtocolError(503, "Товч командын хадгалалт бэлэн биш байна.");
const invalidRequest = () => new ProtocolError(400, "Товч командын хүсэлт буруу байна.");

function validTimeZone(zone: string) {
  if (!zone || zone.length > 100 || !/^[a-zA-Z][a-zA-Z0-9/_+\-]*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function parseQuickCommandSubmission(value: unknown): Submission {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidRequest();
  const { version, operationId, command, submittedAt, timezone, source } = value as Record<string, unknown>;
  if (version !== 1 || source !== "android-notification" || !validId(operationId)
      || typeof command !== "string" || !command.trim() || command.length > COMMAND_LENGTH
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(command)
      || typeof submittedAt !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(submittedAt)
      || typeof timezone !== "string" || !validTimeZone(timezone)) throw invalidRequest();
  const date = new Date(submittedAt);
  const calendarDay = new Date(`${submittedAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(calendarDay.getTime()) ||
      calendarDay.toISOString().slice(0, 10) !== submittedAt.slice(0, 10)) throw invalidRequest();
  return { operationId, command: command.trim(), submittedAt: date.toISOString(), timezone, source };
}

export async function readQuickCommandCatalog(): Promise<QuickCommandCatalog> {
  const available = quickCommandStorageAvailable();
  return { version: 1, available, commands: commandDefinitions(),
    history: available ? await readCommandHistory() : [] };
}

function rejection(error: ProtocolError, operationId: string, code?: string): QuickCommandOutcome {
  return { status: error.status, reply: { version: 1, ok: false, operationId, code,
    executedAt: new Date().toISOString(), message: error.code } };
}

async function execute(input: Submission): Promise<QuickCommandOutcome> {
  const { operationId, command, timezone, source, pauseOperationId } = input;
  const parsed = parseCommand(command);
  const definition = parsed?.definition;
  const code = definition?.code;
  const now = Date.now();
  const submittedAt = Date.parse(input.submittedAt);
  if (submittedAt < now - COMMAND_MAX_AGE_MS || submittedAt > now + MAX_FUTURE_MS) {
    return rejection(new ProtocolError(400, "Командын илгээсэн огноо хүчингүй болсон."), operationId, code);
  }
  const fingerprint = await hash({ command, timezone, source, submittedAt: pauseOperationId ? null : input.submittedAt,
    pauseOperationId: pauseOperationId ?? null });
  const canPersist = quickCommandStorageAvailable();
  const history: QuickCommandHistory = {
    operationId, ...(code ? { code } : {}), command: definition ? `${definition.code} ${definition.aliases[0]}` : "Танигдаагүй команд",
    submittedAt: input.submittedAt, source, status: "pending",
  };
  const remembered = canPersist ? await writeCommandHistory({ ...history, fingerprint }) : null;
  if (remembered?.outcome) return remembered.outcome;
  const pending = remembered ?? history;

  let outcome: QuickCommandOutcome;
  try {
    if (!parsed) throw new ProtocolError(400, "Команд танигдсангүй. help гэж бичиж лавлахыг үзнэ үү.");
    if (!parsed.definition.run) throw new ProtocolError(422, "Энэ команд хараахан ашиглах боломжгүй байна.");
    if (!parsed.definition.available()) throw unavailable();
    outcome = await parsed.definition.run(parsed.args, {
      operationId, fingerprint, source, pauseOperationId,
      date: calendarDateInTimeZone(timezone, new Date(pending.submittedAt)),
      today: calendarDateInTimeZone(timezone, new Date(now)),
    });
  } catch (error) {
    if (!(error instanceof ProtocolError) || error.status >= 500) throw error;
    outcome = rejection(error, operationId, code);
  }
  if (!canPersist) return outcome;

  const accepted = await writeCommandHistory({
    ...history, submittedAt: pending.submittedAt, fingerprint, outcome,
    status: outcome.reply.ok ? "completed" : "rejected",
    executedAt: outcome.reply.executedAt!, message: outcome.reply.message,
  });
  return accepted.outcome!;
}

export function executeQuickCommand(value: unknown) {
  return execute(parseQuickCommandSubmission(value));
}

/** Only authenticated Inbox handlers can supply the trusted source and expected pause. */
export function enableTrackingFromInbox(
  operationId: string,
  source: Exclude<QuickCommandSource, "android-notification">,
  pauseOperationId: string,
) {
  if (!validId(operationId) || !/^[a-zA-Z0-9_-]{16,100}$/.test(pauseOperationId) ||
      (source !== "android-inbox" && source !== "web-inbox")) throw invalidRequest();
  return execute({ operationId, command: "enable", source, pauseOperationId,
    submittedAt: new Date().toISOString(), timezone: DEFAULT_TIME_ZONE });
}
