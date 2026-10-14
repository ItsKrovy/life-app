// One registry for scheduled and manual sync. Importing a store
// registers it without starting a timer or making a network request.
const refreshers = new Map<string, () => Promise<unknown>>();
const listeners = new Set<() => void>();
const checks = new Set<() => Promise<unknown>>();
const pending = new Map<() => Promise<unknown>, Promise<unknown>>();
const checkedAt = new Map<() => Promise<unknown>, number>();
const checkIntervals = new Map<() => Promise<unknown>, number>();
export function registerSyncCheck(check: () => Promise<unknown>, intervalMs = 0) {
  checks.add(check);
  checkIntervals.set(check, intervalMs);
  return () => { checks.delete(check); checkedAt.delete(check); checkIntervals.delete(check); };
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
  return () => { if (refreshers.get(path) === refresh) refreshers.delete(path); };
}
export async function refreshDocuments(paths?: Iterable<string>, options?: { forceChecks?: boolean }) {
  const selected = [...(paths ?? refreshers.keys())].flatMap(path => {
    const refresh = refreshers.get(path);
    return refresh ? [refresh] : [];
  });
  const dueChecks = [...checks].filter(check => {
    const last = checkedAt.get(check);
    return options?.forceChecks || last === undefined || Date.now() - last >= (checkIntervals.get(check) ?? 0);
  });
  dueChecks.forEach(check => checkedAt.set(check, Date.now()));
  await Promise.allSettled([...new Set([...selected, ...dueChecks])].map(runOnce));
  listeners.forEach(fn => fn());
}
export function subscribeSyncComplete(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
