import { createModuleStore } from "@/lib/module-store";
import {
  emptyActionLogDoc,
  mergeActionLogDoc,
  normalizeActionLogDoc,
  unionActionLogDocs,
  type ActionLogDoc,
  type ActionLogEntry,
} from "./action-log";
import { SPEND_LOGS_PATH } from "./paths";

export { SPEND_LOGS_PATH };

export const ACTION_LOG_LOCAL_KEY = "life:spend-logs-v1";

export const actionLogStore = createModuleStore<ActionLogDoc>({
  id: "spend-logs",
  title: "Зардлын бүртгэл",
  blobPath: SPEND_LOGS_PATH,
  localKey: ACTION_LOG_LOCAL_KEY,
  defaultValue: emptyActionLogDoc,
  normalize: normalizeActionLogDoc,
  getUpdatedAt: (doc) => doc.updatedAt || undefined,
  merge: mergeActionLogDoc,
});

export function recordActionLogs(entries: ActionLogEntry[]): void {
  if (!entries.length) return;
  const incoming: ActionLogDoc = {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries,
  };
  actionLogStore.set((prev) => unionActionLogDocs(prev, incoming));
}
