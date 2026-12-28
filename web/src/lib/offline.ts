/**
 * Offline runtime for the hub.
 *
 * The UI is cached by /sw.js after the first online visit. Module data
 * already lives in localStorage; this file (1) skips server auth when the
 * network is down, (2) tracks online/offline for the shell badge, and
 * (3) retains explicit retry hooks for manual refresh.
 */

import { getAuthStatus } from "@/lib/auth.functions";

/** Keep in sync with public/sw.js */
export const OFFLINE_CACHE = "life-offline-v4";

const AUTH_CACHE_KEY = "life:auth-status-v1";

export type CachedAuthStatus = {
  enabled: boolean;
  authenticated: boolean;
  securityV2?: boolean;
  requiresV2?: boolean;
  hasV2Session?: boolean;
};

let runtimeStarted = false;
let online = typeof navigator === "undefined" ? true : navigator.onLine;
const onlineListeners = new Set<() => void>();
const syncRetries = new Set<() => void>();

function notifyOnline() {
  onlineListeners.forEach((listener) => listener());
}

function setOnline(next: boolean) {
  if (online === next) return;
  online = next;
  notifyOnline();
}

function runSyncRetries() {
  syncRetries.forEach((fn) => {
    try {
      fn();
    } catch {
      // Stores handle their own errors.
    }
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    setOnline(true);
    // The foreground sync controller catches up visible clients on reconnect.
  });
  window.addEventListener("offline", () => {
    setOnline(false);
  });
}

export function subscribeOnline(listener: () => void): () => void {
  onlineListeners.add(listener);
  return () => {
    onlineListeners.delete(listener);
  };
}

export function getOnlineSnapshot(): boolean {
  return online;
}

export function getServerOnlineSnapshot(): boolean {
  return true;
}

export function registerSyncRetry(fn: () => void): () => void {
  syncRetries.add(fn);
  return () => {
    syncRetries.delete(fn);
  };
}

export function retryPendingSync(): void {
  runSyncRetries();
}

export function isNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/unauthorized/i.test(message)) return false;
  if (err instanceof DOMException && err.name === "AbortError") return false;
  if (err instanceof TypeError) return true;
  return /failed to fetch|networkerror|load failed|fetch failed|offline|err_internet|err_name_not_resolved|network request failed/i.test(
    message,
  );
}

export function rememberAuthStatus(status: CachedAuthStatus): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(status));
  } catch {
    // Quota / private mode — hub still works for this session.
  }
}

export function readCachedAuthStatus(): CachedAuthStatus | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(AUTH_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Partial<Record<keyof CachedAuthStatus, unknown>>;
    if (typeof obj.enabled !== "boolean") return null;
    if (typeof obj.authenticated !== "boolean") return null;
    return { enabled: obj.enabled, authenticated: obj.authenticated, securityV2: obj.securityV2 === true,
      requiresV2: obj.requiresV2 === true, hasV2Session: obj.hasV2Session === true };
  } catch {
    return null;
  }
}

export function clearCachedAuthStatus(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(AUTH_CACHE_KEY);
}

/**
 * Server auth when reachable; last known status when the RPC fails.
 * Callers that throw `redirect` should rethrow it themselves.
 */
export async function readAuthStatus(): Promise<CachedAuthStatus> {
  try {
    const status = await getAuthStatus();
    rememberAuthStatus(status);
    return status;
  } catch (err) {
    const cached = readCachedAuthStatus();
    if (cached) return cached.hasV2Session || cached.requiresV2 ? { ...cached, authenticated: false } : cached;
    throw err;
  }
}

function monitorV2Session() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const root = "/api/security-v2/";
  const isHub = () => location.pathname !== "/login" && !location.pathname.startsWith(root);
  const lock = () => { location.replace("/login?" + new URLSearchParams({ from: location.pathname + location.search })); };
  const check = async () => {
    clearTimeout(timer);
    if (!isHub() || document.visibilityState !== "visible") return;
    const current = await readAuthStatus();
    if (!current.hasV2Session && !current.requiresV2) {
      if (current.enabled && !current.authenticated) lock();
      return;
    }
    if (!navigator.onLine) { lock(); return; }
    const response = await fetch(root + "me", { cache: "no-store" });
    if (response.status === 401) {
      if (!navigator.locks) { lock(); return; }
      const renewed = await navigator.locks.request("life-v2-session", async () => {
        const state = await fetch(root + "me", { cache: "no-store" });
        if (state.ok || state.status !== 401) return state;
        return fetch(root + "session/refresh", { method: "POST", headers: { "Content-Type": "application/json" },
          body: "{}", cache: "no-store" });
      });
      if (!renewed.ok) { lock(); return; }
      window.dispatchEvent(new Event("life-v2-session-renewed"));
      timer = setTimeout(run, 800_000);
    } else if (response.ok) {
      const { expiresAt } = await response.json();
      const remaining = Date.parse(expiresAt) - Date.now();
      if (Number.isFinite(remaining)) timer = setTimeout(run, Math.max(1_000, Math.min(remaining + 250, 900_000)));
    } else {
      lock();
    }
  };
  const run = () => { void check().catch(() => {
    const cached = readCachedAuthStatus();
    if (isHub() && (cached?.hasV2Session || cached?.requiresV2)) lock();
  }); };
  window.addEventListener("storage", event => {
    if (isHub() && event.key === AUTH_CACHE_KEY && event.newValue === null) lock();
  });
  window.addEventListener("online", run);
  window.addEventListener("offline", run);
  document.addEventListener("visibilitychange", run);
  run();
}

function isCacheableUrl(url: URL): boolean {
  if (url.origin !== location.origin) return false;
  if (url.pathname.startsWith("/_serverFn")) return false;
  if (url.pathname.startsWith("/api/")) return false;
  return true;
}

async function warmOfflineCache(): Promise<void> {
  if (!("caches" in window)) return;
  const cache = await caches.open(OFFLINE_CACHE);
  const urls = new Set<string>([
    location.href,
    `${location.origin}/`,
    `${location.origin}/login`,
    `${location.origin}/spend/pause`,
    `${location.origin}/manifest.webmanifest`,
    `${location.origin}/favicon.ico`,
    `${location.origin}/icons/icon-192.png`,
    `${location.origin}/icons/icon-512.png`,
    `${location.origin}/icons/icon.svg`,
  ]);
  for (const entry of performance.getEntriesByType("resource")) {
    try {
      const url = new URL(entry.name, location.origin);
      if (isCacheableUrl(url)) urls.add(url.href);
    } catch {
      // ignore malformed resource names
    }
  }
  await Promise.all(
    [...urls].filter(href => isCacheableUrl(new URL(href))).map(async (href) => {
      try {
        const response = await fetch(href, { credentials: "same-origin" });
        if (response.ok) await cache.put(href, response);
      } catch {
        // Skip anything the current visit never actually loaded.
      }
    }),
  );
}

async function registerServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
  });
  if (registration.waiting) {
    registration.waiting.postMessage({ type: "SKIP_WAITING" });
  }
}

export function startOfflineRuntime(): void {
  if (typeof window === "undefined") return;
  if (runtimeStarted) return;
  runtimeStarted = true;
  monitorV2Session();
  if (import.meta.env.DEV) return;
  void (async () => {
    try {
      await registerServiceWorker();
    } catch {
      // HTTP, private mode, or blocked SW — app still works online.
    }
    try {
      await warmOfflineCache();
    } catch {
      // Cache miss is fine; the next visit can try again.
    }
    window.setTimeout(() => {
      void warmOfflineCache();
    }, 2500);
  })();
}
