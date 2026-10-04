// One registry for scheduled sync and Pusher invalidations. Importing a store
// registers it without starting a timer or making a network request.
const refreshers = new Map<string, () => Promise<unknown>>();
const listeners = new Set<() => void>();
const checks = new Set<() => Promise<unknown>>();
const requests = new Set<() => void>();
const pending = new Map<() => Promise<unknown>, Promise<unknown>>();
export function registerSyncCheck(check: () => Promise<unknown>) {
  checks.add(check);
  return () => { checks.delete(check); };
}
/** A data edit or navigation requests a prompt sync through the shell. */
export function requestSync() {
  requests.forEach(fn => fn());
}
export function subscribeSyncRequests(fn: () => void) {
  requests.add(fn);
  return () => { requests.delete(fn); };
}
function runOnce(refresh: () => Promise<unknown>) {
  const current = pending.get(refresh);
  if (current) return current;
  const result = Promise.resolve().then(refresh).finally(() => { pending.delete(refresh); });
  pending.set(refresh, result);
  return result;
}
export function registerDocumentRefresh(path: string, refresh: () => Promise<unknown>) {
  refreshers.set(path, refresh);
}
export async function refreshDocuments(paths?: Iterable<string>) {
  const selected = [...(paths ?? refreshers.keys())].flatMap(path => {
    const refresh = refreshers.get(path);
    return refresh ? [refresh] : [];
  });
  await Promise.allSettled([...new Set([...selected, ...checks])].map(runOnce));
  listeners.forEach(fn => fn());
}
export function subscribeSyncComplete(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
