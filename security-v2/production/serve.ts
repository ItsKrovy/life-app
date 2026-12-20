import { createServer } from "node:https";
import { lstat, readFile } from "node:fs/promises";
import { ready } from "@serenity-kit/opaque";
import { AuthAuthority } from "../authority/auth.ts";
import { authorityHandler } from "../authority/http.ts";
import { GoogleOwnerProof } from "../owner.ts";
import { startRealtimeRevocations } from "./realtime-revocation.ts";
import { configuration, connect, httpsOrigin, portalAssets } from "./runtime.ts";

async function privateFile(path: string | undefined) {
  if (!path) throw new Error("Missing private issuer file");
  const info = await lstat(path);
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error("Issuer private files must be owner-only");
  return readFile(path, "utf8");
}

async function main() {
  const config = configuration();
  const origin = httpsOrigin(process.env.LIFE_ISSUER_ORIGIN ?? "");
  const hub = httpsOrigin(process.env.LIFE_ISSUER_WEB_ORIGIN ?? "");
  const mode = process.env.LIFE_FINANCIAL_MODE;
  if (mode !== undefined && mode !== "encrypted-v1") throw new Error("Unknown financial mode");
  const encryptedOnly = mode === "encrypted-v1";
  if (encryptedOnly && hub.origin === origin.origin) throw new Error("Dedicated issuer origin required");
  const vaultPilot = process.env.LIFE_ISSUER_VAULT_PILOT === "1";
  if (vaultPilot) {
    const { assertSyntheticSandbox } = await import("../development/isolation.ts");
    assertSyntheticSandbox(process.env);
    const target = new URL(config.databaseUrl);
    if (origin.origin !== "https://localhost:8790" || hub.origin !== "https://localhost:8791" ||
        target.host !== "127.0.0.1:58790" || target.pathname !== "/life_pilot_auth") {
      throw new Error("Vault pilot requires the synthetic issuer");
    }
  }
  const audience = process.env.LIFE_ISSUER_GOOGLE_CLIENT_ID?.trim();
  if (!audience || !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/u.test(audience)) throw new Error("Invalid Google audience");
  const port = Number(process.env.LIFE_ISSUER_PORT ?? (origin.port || "443"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid issuer port");
  const [state, key, cert, assets] = await Promise.all([
    privateFile(process.env.LIFE_ISSUER_STATE_FILE),
    privateFile(process.env.LIFE_ISSUER_TLS_KEY_FILE),
    readFile(process.env.LIFE_ISSUER_TLS_CERT_FILE ?? "", "utf8"),
    portalAssets(vaultPilot || encryptedOnly),
    ready,
  ]);
  const { setup, stateKey } = JSON.parse(state);
  if (typeof setup !== "string" || !/^[A-Za-z0-9_-]{171}$/u.test(setup)
    || typeof stateKey !== "string" || !/^[0-9a-f]{64}$/u.test(stateKey)) throw new Error("Invalid issuer state");
  const sql = await connect(config);
  let stopRealtime: (() => Promise<void>) | undefined;
  try {
    const [valid] = await sql`select exists (
      select 1 from life_auth.deployment d cross join life_auth.account a
      where d.singleton and a.singleton and d.id=${config.authority} and a.recovery_digest is not null
    ) as ready`;
    if (!valid?.ready) throw new Error("Authority database identity does not match");
    if (vaultPilot) {
      const [target] = await sql`select current_database() as db, host(inet_server_addr()) as address,
        inet_server_port() as port, current_setting('data_directory') as directory,
        exists (select 1 from information_schema.columns where table_schema = 'life_auth'
          and table_name = 'account' and column_name = 'vault' and data_type = 'jsonb') as migrated`;
      if (target.db !== "life_pilot_auth" || target.address !== "127.0.0.1" || target.port !== 58790 ||
          target.directory !== process.env.LIFE_SYNTHETIC_RUNTIME + "/postgres" || !target.migrated) {
        throw new Error("Vault pilot database mismatch");
      }
    }
    if (encryptedOnly) {
      // Require prior explicit provisioning. Never migrate at startup.
      const [schema] = await sql`select exists(select from information_schema.columns where
        table_schema = 'life_auth' and table_name = 'account' and column_name = 'vault' and data_type = 'jsonb') as ready`;
      if (!schema.ready) throw new Error("Vault schema required");
    }
    stopRealtime = await startRealtimeRevocations(sql);
    const auth = new AuthAuthority(sql, setup, Buffer.from(stateKey, "hex"),
      { audience, proof: new GoogleOwnerProof(audience) }, "production", vaultPilot, encryptedOnly);
    const service = createServer({ cert, key, minVersion: "TLSv1.2", requestTimeout: 10_000, headersTimeout: 10_000 },
      authorityHandler(auth, [origin.origin, hub.origin], assets, true));
    service.maxHeadersCount = 48;
    const counts = new Map<number, number>();
    let timer: ReturnType<typeof setInterval> | undefined;
    if (process.env.LIFE_ISSUER_DIAGNOSTICS === "1") {
      service.on("request", (_request, response) => {
        response.once("finish", () => {
          const status = response.statusCode;
          counts.set(status, (counts.get(status) ?? 0) + 1);
        });
      });
      timer = setInterval(() => {
        if (counts.size) console.log(JSON.stringify({ issuerStatusCounts: Object.fromEntries(counts) }));
        counts.clear();
      }, 60_000).unref();
    }
    await new Promise<void>((resolve, reject) => {
      service.once("error", reject);
      service.listen(port, process.env.LIFE_ISSUER_BIND ?? "127.0.0.1", resolve);
    });
    console.log("Life HTTPS authorization issuer is listening");
    await new Promise<void>(resolve => {
      process.once("SIGTERM", resolve);
      process.once("SIGINT", resolve);
    });
    await new Promise<void>(resolve => service.close(() => resolve()));
    clearInterval(timer);
  } finally {
    try {
      await stopRealtime?.();
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
}

main().catch(() => {
  console.error("Issuer startup failed. Check the HTTPS, private state, database and authority settings.");
  process.exitCode = 1;
});
