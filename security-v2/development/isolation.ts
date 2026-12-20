import { X509Certificate } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { isAbsolute } from "node:path";
import { realtimeProfile, realtimeProxy, type TestPusherApp } from "./realtime-acceptance.ts";

const systemCredentials = /^(DATABASE_URL|PG(?:HOST|PORT|USER|PASSWORD|DATABASE|SERVICE|OPTIONS|SSL)|DOCUMENT_STORAGE|APP_PASSWORD|SMS_SECRET|MOBILE_SECRET|COORDINATOR_|REPLICA_|STORAGE_NAMESPACE|BLOB_|CLOUDFLARE_|PUSHER_|RESEND_|OPENAI_|OPENROUTER_|TMDB_|CRON_SECRET|X_CRON_SECRET|FINANCE_REPORT|LIFE_AUTH_V2_|LIFE_FINANCIAL_|LIFE_VAULT_|LIFE_ISSUER_|LIFE_PUSHER_|AWS_|VERCEL_|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|NODE_USE_ENV_PROXY|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)/iu;
const profile = "life-synthetic-isolated-v1";
const fixtureId = /^[a-f0-9]{64}$/u;

export function rejectInheritedCredentials(env: NodeJS.ProcessEnv) {
  const conflicting = Object.keys(env).filter(key => env[key] && (systemCredentials.test(key) || key.startsWith("LIFE_SYNTHETIC_")));
  if (conflicting.length) throw new Error("Remove inherited settings before starting the synthetic pilot: " + conflicting.sort().join(", "));
}

export function namespaceId(kind: "net" | "mnt" | "pid" = "net") {
  return readlinkSync("/proc/self/ns/" + kind);
}

export function assertIsolatedNetwork(parentNetwork: string) {
  if (!/^net:\[\d+\]$/u.test(parentNetwork) || parentNetwork === namespaceId() ||
      Object.values(networkInterfaces()).flat().some(address => address && !address.internal)) {
    throw new Error("The synthetic pilot requires a separate loopback-only network namespace");
  }
}

export function assertSyntheticSandbox(env: NodeJS.ProcessEnv) {
  assertIsolatedNetwork(env.LIFE_SYNTHETIC_PARENT_NETWORK ?? "");
  for (const [kind, outside] of [["mnt", env.LIFE_SYNTHETIC_PARENT_MOUNT], ["pid", env.LIFE_SYNTHETIC_PARENT_PID]] as const) {
    if (!outside || !new RegExp(`^${kind}:\\[\\d+\\]$`, "u").test(outside) || outside === namespaceId(kind)) {
      throw new Error("The synthetic pilot requires separate filesystem and process namespaces");
    }
  }
}

export function rejectDotenv(directory: string) {
  if (readdirSync(directory).some(name => name === ".env" || name.startsWith(".env."))) {
    throw new Error("Synthetic application directory contains a dotenv file");
  }
}

type Identity = {
  profile: string;
  id: string;
  runtime: string;
  network: string;
  databaseUrl: string;
  verifierUrl: string;
  authority: string;
  legacyWeb: string;
  legacyMobile: string;
  legacySms: string;
  caCertificate: string;
  certificate: string;
  certificateKey: string;
  realtime?: TestPusherApp;
  privateOnly?: boolean;
};

export function validateSyntheticWeb(env: NodeJS.ProcessEnv, directory = process.cwd()): Identity | null {
  const requested = Object.keys(env).some(key => key.startsWith("LIFE_SYNTHETIC_"));
  if (!requested) return null;
  const selected = env.LIFE_SYNTHETIC_PROFILE;
  if (selected !== profile && selected !== realtimeProfile) throw new Error("Unrecognized synthetic environment");
  assertSyntheticSandbox(env);
  rejectDotenv(directory);
  const file = env.LIFE_SYNTHETIC_IDENTITY_FILE ?? "";
  if (!isAbsolute(file)) throw new Error("Synthetic identity file is missing");
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) !== 0) {
    throw new Error("Synthetic identity must be an owner-only file");
  }
  const identity = JSON.parse(readFileSync(file, "utf8")) as Identity;
  if (identity.privateOnly && (identity.realtime || !/\/isolated-https-pilots\/sealed-[a-z0-9-]{8,23}$/u.test(identity.runtime)))
    throw new Error("Unexpected sealed runtime");
  if (identity.profile !== selected || !fixtureId.test(identity.id) || identity.network !== namespaceId() ||
      Boolean(identity.realtime) !== (selected === realtimeProfile)) {
    throw new Error("Synthetic identity does not match the active namespace");
  }
  const expected: NodeJS.ProcessEnv = {
    ...(identity.privateOnly ? { LIFE_FINANCIAL_MODE: "encrypted-v1", LIFE_AUTH_V2_POLICY: "required" } : {}),
    DATABASE_URL: identity.databaseUrl,
    DOCUMENT_STORAGE: "legacy",
    APP_PASSWORD: identity.legacyWeb,
    SMS_SECRET: identity.legacySms,
    MOBILE_SECRET: identity.legacyMobile,
    NODE_EXTRA_CA_CERTS: identity.caCertificate,
    LIFE_AUTH_V2_PILOT: "1",
    LIFE_AUTH_V2_AUTHORITY: identity.authority,
    LIFE_AUTH_V2_DATABASE_URL: identity.verifierUrl,
    LIFE_AUTH_V2_ISSUER_ORIGIN: "https://localhost:8790",
    LIFE_AUTH_V2_WEB_ORIGIN: "https://localhost:8791",
    ...(identity.realtime ? {
      ...realtimeProxy,
      LIFE_PUSHER_PRIVATE: "1",
      PUSHER_APP_ID: identity.realtime.appId,
      PUSHER_KEY: identity.realtime.key,
      PUSHER_SECRET: identity.realtime.secret,
      PUSHER_CLUSTER: identity.realtime.cluster,
    } : {}),
  };
  const flexible = new Set(["LIFE_AUTH_V2_CA_PEM", "LIFE_AUTH_V2_LEGACY_UNTIL"]);
  for (const [key, value] of Object.entries(expected)) {
    if (!value || env[key] !== value) throw new Error("Unexpected synthetic setting: " + key);
  }
  for (const [key, value] of Object.entries(env)) {
    if (value && systemCredentials.test(key) && !(key in expected) && !flexible.has(key)) {
      throw new Error("Forbidden synthetic provider setting: " + key);
    }
  }
  const ca = readFileSync(identity.caCertificate, "utf8");
  if (env.LIFE_SYNTHETIC_WEB_TLS_CERT !== identity.certificate ||
      env.LIFE_SYNTHETIC_WEB_TLS_KEY !== identity.certificateKey ||
      env.LIFE_AUTH_V2_CA_PEM !== ca) {
    throw new Error("Unexpected synthetic TLS settings");
  }
  const anchor = new X509Certificate(ca);
  const leaf = new X509Certificate(readFileSync(identity.certificate));
  if (!anchor.ca || leaf.ca || !leaf.checkHost("localhost") ||
      !leaf.checkIssued(anchor) || !leaf.verify(anchor.publicKey)) {
    throw new Error("Unexpected synthetic HTTPS certificate chain");
  }
  for (const [value, database] of [[identity.databaseUrl, "life_pilot_data"], [identity.verifierUrl, "life_pilot_auth"]]) {
    const url = new URL(value);
    if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "58790" ||
        url.pathname !== "/" + database || url.search || url.hash) throw new Error("Unexpected synthetic database target");
  }
  return identity;
}

export const syntheticProfile = profile;

export function matchesSyntheticRequest(identity: { id: string } | null, requestId: string | null) {
  return requestId === (identity?.id ?? null);
}
