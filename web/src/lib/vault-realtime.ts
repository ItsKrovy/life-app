import { openDocumentSocket } from "./document-socket";
import { createLiveSync } from "./live-sync";

export function listenVault(input: unknown, refresh: () => Promise<void>, lock: () => void) {
  const config = input as Record<string, unknown> | null;
  if (config?.enabled !== true || config.channel !== "presence-life-documents" ||
      typeof config.cluster !== "string" || !/^[a-z0-9-]{1,32}$/u.test(config.cluster) ||
      typeof config.key !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/u.test(config.key)) return;
  let stopped = false;
  const live = createLiveSync(refresh, new Set(["vault/shadow.json"]));
  const socket = openDocumentSocket({ key: config.key, cluster: config.cluster, channel: config.channel }, {
    changed: live.changed,
    connected: live.reconnect,
    stopped: () => stopped,
    rejected(status) { if (status === 401 || status === 403) lock(); },
  }, true);
  return () => { stopped = true; live.stop(); socket.disconnect(); };
}
