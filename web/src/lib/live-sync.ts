import { DOCUMENT_PATHS } from "./storage-protocol";

/** Batch invalidations, including events that arrive during an existing read. */
export function createLiveSync(refresh: (paths?: Iterable<string>) => Promise<unknown>,
  accepted: ReadonlySet<string> = DOCUMENT_PATHS) {
  const paths = new Set<string>();
  const seen = new Set<string>();
  let all = false;
  let running = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (stopped || running || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      const selected = all ? undefined : [...paths];
      all = false;
      paths.clear();
      running = true;
      void Promise.resolve().then(() => refresh(selected)).catch(() => {
        // Stores retain cached/local edits and expose retry in the UI.
      }).finally(() => {
        running = false;
        if (all || paths.size) schedule();
      });
    }, 300);
  };
  return {
    changed(value: unknown) {
      if (!value || typeof value !== "object") return;
      const event = value as { pathname?: unknown; operationId?: unknown };
      if (typeof event.pathname !== "string" || !accepted.has(event.pathname) ||
        typeof event.operationId !== "string" || !event.operationId || event.operationId.length > 256) return;
      const key = `${event.pathname}\n${event.operationId}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 1000) seen.delete(seen.values().next().value!);
      paths.add(event.pathname);
      schedule();
    },
    reconnect() { all = true; schedule(); },
    stop() { stopped = true; clearTimeout(timer); paths.clear(); },
  };
}
