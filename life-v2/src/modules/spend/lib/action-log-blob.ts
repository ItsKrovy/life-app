import { loadDocument, saveDocument } from "@/lib/db/storage";
import {
  emptyActionLogDoc,
  normalizeActionLogDoc,
  unionActionLogDocs,
  type ActionLogDoc,
  type ActionLogEntry,
} from "./action-log";
import { SPEND_LOGS_PATH } from "./paths";

export { SPEND_LOGS_PATH };

type LogsEnvelope = {
  updatedAt: string;
  data: unknown;
};

export async function loadActionLogs(): Promise<ActionLogDoc> {
  const row = await loadDocument(SPEND_LOGS_PATH);
  if (!row) return emptyActionLogDoc();
  const parsed = row.payload as Partial<LogsEnvelope>;
  if (parsed && typeof parsed === "object" && parsed.data !== undefined) {
    return normalizeActionLogDoc(parsed.data);
  }
  return normalizeActionLogDoc(parsed);
}

export async function saveActionLogs(doc: ActionLogDoc): Promise<string> {
  const updatedAt = new Date();
  const next: ActionLogDoc = {
    ...doc,
    version: 1,
    updatedAt: updatedAt.toISOString(),
  };
  const envelope: LogsEnvelope = {
    updatedAt: next.updatedAt,
    data: next,
  };
  await saveDocument(SPEND_LOGS_PATH, envelope, updatedAt);
  return next.updatedAt;
}

/** Load ∪ incoming, never delete. Safe to call from cron / SMS. */
export async function appendActionLogs(
  entries: ActionLogEntry[],
): Promise<void> {
  if (!entries.length) return;
  const current = await loadActionLogs();
  const incoming: ActionLogDoc = {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries,
  };
  await saveActionLogs(unionActionLogDocs(current, incoming));
}
