import { createHash, createHmac } from "node:crypto";
import type { Sql } from "postgres";

export async function deliverRealtimeRevocation(sql: Sql, terminate: (device: string) => Promise<void>) {
  return sql.begin(async tx => {
    const [job] = await tx<{ device: string; attempts: number }[]>`
      select device, attempts from life_auth.realtime_disconnect
      where retry_at <= clock_timestamp()
      order by retry_at limit 1 for update skip locked`;
    if (!job) return false;
    try {
      await terminate(job.device);
    } catch {
      const seconds = Math.min(300, 2 ** Math.min(job.attempts, 9));
      await tx`update life_auth.realtime_disconnect set attempts = attempts + 1,
        retry_at = clock_timestamp() + (${seconds} * interval '1 second') where device = ${job.device}`;
      return true;
    }
    await tx`delete from life_auth.realtime_disconnect where device = ${job.device}`;
    return true;
  });
}

export function createPusherDisconnect(env: NodeJS.ProcessEnv) {
  const appId = env.LIFE_ISSUER_PUSHER_APP_ID;
  const key = env.LIFE_ISSUER_PUSHER_KEY;
  const secret = env.LIFE_ISSUER_PUSHER_SECRET;
  const cluster = env.LIFE_ISSUER_PUSHER_CLUSTER;
  if ([appId, key, secret, cluster].every(v => v === undefined)) return null;
  if (!appId || !/^[1-9]\d*$/u.test(appId) || !key || !/^[a-z0-9]+$/iu.test(key) ||
    !secret || !/^[a-z0-9]+$/iu.test(secret) || !cluster || !/^[a-z][a-z0-9-]*$/iu.test(cluster)) {
    throw new Error("Invalid Pusher disconnection configuration");
  }
  const body = "{}";
  const bodyHash = createHash("md5").update(body).digest("hex");
  return async (device: string) => {
    const path = `/apps/${appId}/users/${encodeURIComponent(device)}/terminate_connections`;
    const query = new URLSearchParams({
      auth_key: key, auth_timestamp: String(Math.floor(Date.now() / 1000)), auth_version: "1.0", body_md5: bodyHash,
    });
    const signature = createHmac("sha256", secret).update(`POST\n${path}\n${query}`).digest("hex");
    query.set("auth_signature", signature);
    const response = await fetch(`https://api-${cluster}.pusher.com${path}?${query}`, {
      method: "POST", body, headers: { "content-type": "application/json" }, redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Pusher disconnection failed");
  };
}

export async function startRealtimeRevocations(sql: Sql, env = process.env) {
  const configured = createPusherDisconnect(env);
  if (!configured) return async () => {};
  const terminate = configured;
  await sql`select device from life_auth.realtime_disconnect limit 0`;
  let stopped = false;
  let pending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let worker: Promise<void> | undefined;
  function wake() {
    if (stopped) return;
    pending = true;
    if (worker) return;
    clearTimeout(timer);
    worker = drain().finally(() => {
      worker = undefined;
      if (pending) wake();
    });
  }
  async function drain() {
    pending = false;
    try {
      while (!stopped && await deliverRealtimeRevocation(sql, terminate)) {
        // Another due grant can proceed even if an earlier provider call failed.
      }
      if (stopped) return;
      const [next] = await sql<{ delay: number | null }[]>`
        select extract(epoch from min(retry_at) - clock_timestamp())::float8 as delay
        from life_auth.realtime_disconnect`;
      if (next?.delay != null) timer = setTimeout(wake, Math.max(100, next.delay * 1000)).unref();
    } catch {
      if (!stopped) timer = setTimeout(wake, 5000).unref();
    }
  }
  const listener = await sql.listen("life_realtime_disconnect", wake, wake);
  wake();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await Promise.all([listener.unlisten(), worker]);
  };
}
