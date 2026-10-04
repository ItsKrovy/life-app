/** Refresh on open, return to the app, or reconnect. Coalesce browser events. */
export function startForegroundSync(refresh: () => Promise<unknown>): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let stopped = false;
  const schedule = () => {
    if (stopped || pending || timer !== undefined) return;
    if (!navigator.onLine || document.visibilityState === "hidden") return;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || !navigator.onLine || document.visibilityState === "hidden") return;
      pending = true;
      void Promise.resolve().then(refresh).catch(() => {
        // Stores retain cached data and report their own sync errors.
      }).finally(() => { pending = false; });
    }, 100);
  };

  window.addEventListener("focus", schedule);
  window.addEventListener("pageshow", schedule);
  window.addEventListener("online", schedule);
  document.addEventListener("visibilitychange", schedule);
  schedule();

  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener("focus", schedule);
    window.removeEventListener("pageshow", schedule);
    window.removeEventListener("online", schedule);
    document.removeEventListener("visibilitychange", schedule);
  };
}
