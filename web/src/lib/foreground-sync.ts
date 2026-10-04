import { subscribeSyncRequests } from "./sync-registry";

/** Refresh on open, return, reconnect, and actions. Coalesce browser events. */
export function startForegroundSync(refresh: () => Promise<unknown>): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let stopped = false;
  let requested = false;
  const schedule = () => {
    if (stopped) return;
    if (!navigator.onLine || document.visibilityState === "hidden") return;
    // An edit during a read needs a subsequent sync; focus events can reuse it.
    if (pending || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || !navigator.onLine || document.visibilityState === "hidden") return;
      requested = false;
      pending = true;
      void Promise.resolve().then(refresh).catch(() => {
        // Stores retain cached data and report their own sync errors.
      }).finally(() => {
        pending = false;
        if (requested) schedule();
      });
    }, 100);
  };

  window.addEventListener("focus", schedule);
  window.addEventListener("pageshow", schedule);
  window.addEventListener("online", schedule);
  document.addEventListener("visibilitychange", schedule);
  const stopRequests = subscribeSyncRequests(() => {
    requested = true;
    schedule();
  });
  schedule();

  return () => {
    stopped = true;
    clearTimeout(timer);
    stopRequests();
    window.removeEventListener("focus", schedule);
    window.removeEventListener("pageshow", schedule);
    window.removeEventListener("online", schedule);
    document.removeEventListener("visibilitychange", schedule);
  };
}
