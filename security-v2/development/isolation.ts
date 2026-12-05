import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { isAbsolute } from "node:path";

const systemCredentials = /^(DATABASE_URL|PG(?:HOST|PORT|USER|PASSWORD|DATABASE|SERVICE|OPTIONS|SSL)|DOCUMENT_STORAGE|APP_PASSWORD|SMS_SECRET|MOBILE_SECRET|COORDINATOR_|REPLICA_|STORAGE_NAMESPACE|BLOB_|CLOUDFLARE_|PUSHER_|RESEND_|OPENAI_|OPENROUTER_|TMDB_|CRON_SECRET|X_CRON_SECRET|FINANCE_REPORT|LIFE_AUTH_V2_|LIFE_ISSUER_|LIFE_PUSHER_|AWS_|VERCEL_|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED)/u;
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
  certificate: string;
  certificateKey: string;
};

export function validateSyntheticWeb(env: NodeJS.ProcessEnv, directory = process.cwd()): Identity | null {
  const requested = Object.keys(env).some(key => key.startsWith("LIFE_SYNTHETIC_"));
  if (!requested) return null;
  if (env.LIFE_SYNTHETIC_PROFILE !== profile) throw new Error("Unrecognized synthetic environment");
  assertSyntheticSandbox(env);
  rejectDotenv(directory);
  const file = env.LIFE_SYNTHETIC_IDENTITY_FILE ?? "";
  if (!isAbsolute(file)) throw new Error("Synthetic identity file is missing");
  const metadata = lstatSync(file);
  if (!metadata.isFile() || metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) !== 0) {
    throw new Error("Synthetic identity must be an owner-only file");
  }
  const identity = JSON.parse(readFileSync(file, "utf8")) as Identity;
  if (identity.profile !== profile || !fixtureId.test(identity.id) || identity.network !== namespaceId()) {
    throw new Error("Synthetic identity does not match the active namespace");
  }
  const expected: NodeJS.ProcessEnv = {
    DATABASE_URL: identity.databaseUrl,
    DOCUMENT_STORAGE: "legacy",
    APP_PASSWORD: identity.legacyWeb,
    SMS_SECRET: identity.legacySms,
    MOBILE_SECRET: identity.legacyMobile,
    NODE_EXTRA_CA_CERTS: identity.certificate,
    LIFE_AUTH_V2_PILOT: "1",
    LIFE_AUTH_V2_AUTHORITY: identity.authority,
    LIFE_AUTH_V2_DATABASE_URL: identity.verifierUrl,
    LIFE_AUTH_V2_ISSUER_ORIGIN: "https://localhost:8790",
    LIFE_AUTH_V2_WEB_ORIGIN: "https://localhost:8791",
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
  if (env.LIFE_SYNTHETIC_WEB_TLS_CERT !== identity.certificate ||
      env.LIFE_SYNTHETIC_WEB_TLS_KEY !== identity.certificateKey ||
      env.LIFE_AUTH_V2_CA_PEM !== readFileSync(identity.certificate, "utf8")) {
    throw new Error("Unexpected synthetic TLS settings");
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
