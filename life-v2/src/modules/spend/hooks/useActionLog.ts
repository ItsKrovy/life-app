import { useSyncExternalStore } from "react";
import type { ActionLogDoc } from "../lib/action-log";
import { actionLogStore } from "../lib/action-log-store";

export type ActionLogStatus = "loading" | "ready" | "empty" | "error";

export function useActionLog(): {
  status: ActionLogStatus;
  doc: ActionLogDoc;
  error: string | null;
} {
  const doc = useSyncExternalStore(
    actionLogStore.subscribe,
    actionLogStore.get,
    actionLogStore.getServer,
  );
  const storage = useSyncExternalStore(
    actionLogStore.subscribeStorage,
    actionLogStore.getStorage,
    actionLogStore.getServerStorage,
  );

  const empty = doc.entries.length === 0;
  const status: ActionLogStatus = empty
    ? storage.status === "boot" ||
      storage.status === "loading" ||
      storage.status === "syncing"
      ? "loading"
      : storage.status === "error"
        ? "error"
        : "empty"
    : "ready";

  return {
    status,
    doc,
    error: storage.error,
  };
}
