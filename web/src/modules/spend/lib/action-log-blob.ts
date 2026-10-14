import { loadDocument, modifyDocument } from "@/lib/db/storage";
import { sameJson } from "@/lib/merge";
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
  return actionLogFromDocument(row.payload);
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
  await appendActionLogs(doc.entries);
  return next.updatedAt;
}

function actionLogFromDocument(payload: unknown): ActionLogDoc {
  if (!payload || typeof payload !== "object") return emptyActionLogDoc();
  const parsed = payload as Partial<LogsEnvelope>;
  if (parsed.data !== undefined) return normalizeActionLogDoc(parsed.data);
  return normalizeActionLogDoc(parsed);
}

/** Load ∪ incoming, never delete. Serialized so two writers cannot drop a line. */
export async function appendActionLogs(
  entries: ActionLogEntry[],
): Promise<void> {
  if (!entries.length) return;
  await modifyDocument(SPEND_LOGS_PATH, (row) => {
    const current = row ? actionLogFromDocument(row.payload) : emptyActionLogDoc();
    const updatedAt = new Date();
    const next: ActionLogDoc = {
      ...unionActionLogDocs(current, {
        version: 1,
        updatedAt: updatedAt.toISOString(),
        entries,
      }),
      version: 1,
      updatedAt: updatedAt.toISOString(),
    };
    // Replayed durable effects must not create another Blob revision or Pusher
    // invalidation when their log entries have already been accepted.
    if (sameJson(current.entries, next.entries)) return { save: null, value: undefined };
    return {
      save: {
        payload: { updatedAt: next.updatedAt, data: next },
        updatedAt,
      },
      value: undefined,
    };
  });
}
