// One registry for scheduled sync and Pusher invalidations. Importing a store
// registers it without starting a timer or making a network request.
const refreshers = new Map<string, () => Promise<unknown>>();
const listeners = new Set<() => void>();
export function registerDocumentRefresh(path: string, refresh: () => Promise<unknown>) {
  refreshers.set(path, refresh);
}
export async function refreshDocuments(paths?: Iterable<string>) {
  await Promise.allSettled([...(paths ?? refreshers.keys())].map(path => refreshers.get(path)?.()));
  listeners.forEach(fn => fn());
}
export function subscribeSyncComplete(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
