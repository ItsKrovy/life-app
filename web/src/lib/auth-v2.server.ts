import { createHash } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { isAuthEnabled, SESSION_COOKIE, verifySessionToken } from "./auth";
import { secretsMatch } from "./secrets";

export const V2_ACCESS_COOKIE = "__Host-life-v2-access";
export const V2_REFRESH_COOKIE = "__Host-life-v2-refresh";
type Audience = "web" | "native";
type Authorization = "allowed" | "denied" | "unavailable";
const token = /^[A-Za-z0-9_-]{43}$/u;
const authorityId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
let sql: Sql | undefined;

const pilotOptIn = () => process.env.LIFE_AUTH_V2_PILOT === "1";
export const authV2Required = () => {
  if (process.env.LIFE_AUTH_V2_POLICY === "required") return true;
  if (!pilotOptIn()) return false;
  const deadline = Date.parse(process.env.LIFE_AUTH_V2_LEGACY_UNTIL ?? "");
  return !Number.isFinite(deadline) || Date.now() >= deadline;
};
export const authPilotEnabled = () => pilotOptIn() || authV2Required();
export const webProtectionEnabled = () => authPilotEnabled() || isAuthEnabled();
const digest = (value: string) => createHash("sha256").update(value).digest();

export function sameV2WebOrigin(request: Request) {
  try {
    const origin = process.env.LIFE_AUTH_V2_WEB_ORIGIN;
    if (!origin) return false;
    const expected = new URL(origin);
    return expected.protocol === "https:" && origin === expected.origin && request.headers.get("origin") === origin;
  } catch {
    return false;
  }
}

function configuration() {
  const authority = process.env.LIFE_AUTH_V2_AUTHORITY?.trim();
  const url = process.env.LIFE_AUTH_V2_DATABASE_URL?.trim();
  if (!authority || !authorityId.test(authority) || !url || url === process.env.DATABASE_URL?.trim()) return null;
  try {
    if (!sql) {
      // The operator provisions a separate database and a restricted verifier role.
      const ca = process.env.LIFE_AUTH_V2_CA_PEM?.trim();
      sql = postgres(url, { max: 1, prepare: false, idle_timeout: 15, connect_timeout: 5,
        ssl: ca ? { ca, rejectUnauthorized: true } : "verify-full",
        connection: { statement_timeout: 4000 }, onnotice() {} });
    }
    return { authority, sql };
  } catch {
    return null;
  }
}

export async function verifyV2Access(
  value: string,
  audience: Audience,
  config = configuration(),
): Promise<Authorization> {
  if (value.length !== 43 || !token.test(value)) return "denied";
  if (!config) return "unavailable";
  try {
    const [row] = await config.sql<{ authority: boolean; accepted: boolean }[]>`
      select * from life_auth.check_app_session(${config.authority}, ${digest(value)}, ${audience === "native"})`;
    return row?.authority ? (row.accepted ? "allowed" : "denied") : "unavailable";
  } catch {
    return "unavailable";
  }
}

export function readAuthCookie(request: Request, name: string) {
  const prefix = name + "=";
  return request.headers.get("cookie")?.split(";").map(pair => pair.trim()).find(pair => pair.startsWith(prefix))?.slice(prefix.length);
}

export async function authorizeWeb(
  legacy: string | undefined,
  v2: string | undefined,
  options: { requireProtection?: boolean; v2Refresh?: string } = {},
): Promise<Authorization> {
  if (authPilotEnabled() && v2 !== undefined) return verifyV2Access(v2, "web");
  if (authV2Required() || (authPilotEnabled() && options.v2Refresh !== undefined)) return "denied";
  if ((authPilotEnabled() || options.requireProtection) && !isAuthEnabled()) return "unavailable";
  return await verifySessionToken(legacy) ? "allowed" : "denied";
}

export function authorizeWebRequest(request: Request, options?: { requireProtection?: boolean }) {
  return authorizeWeb(readAuthCookie(request, SESSION_COOKIE), readAuthCookie(request, V2_ACCESS_COOKIE), {
    ...options, v2Refresh: readAuthCookie(request, V2_REFRESH_COOKIE),
  });
}

export async function authorizeRealtimePrincipal(request: Request, browser: boolean) {
  const access = browser
    ? readAuthCookie(request, V2_ACCESS_COOKIE)
    : request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/u)?.[1];
  if (!authPilotEnabled() || !access || !token.test(access) || (!browser && request.headers.has("sec-fetch-site"))) {
    return "denied";
  }
  const config = configuration();
  if (!config) return "unavailable";
  try {
    const [row] = await config.sql<{ authority: boolean; principal: string | null }[]>`
      select * from life_auth.authorize_realtime_session(${config.authority}, ${digest(access)}, ${!browser})`;
    return row?.authority ? row.principal ?? "denied" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function withRealtimeRecipients(publish: (principals: string[]) => Promise<void>) {
  const config = configuration();
  if (!config) return false;
  return config.sql.begin(async tx => {
    const rows = await tx<{ authority: boolean; principal: string | null }[]>`
      select * from life_auth.realtime_recipients(${config.authority})`;
    if (!rows[0]?.authority) return false;
    // Keep the grants locked through provider delivery so a completed revocation excludes that device.
    await publish(rows.flatMap(row => row.principal ? [row.principal] : []));
    return true;
  });
}

export function hasDeviceAuthorization(request: Request) {
  return request.headers.has("x-mobile-secret") || (authPilotEnabled() && request.headers.has("authorization"));
}

export async function authorizeDevice(request: Request, options: { legacyMissing?: "unavailable" | "denied" } = {}): Promise<Authorization> {
  if (authPilotEnabled() && request.headers.has("authorization")) {
    if (request.headers.has("origin") || request.headers.has("sec-fetch-site")) return "denied";
    const access = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.get("authorization") ?? "")?.[1];
    return access ? verifyV2Access(access, "native") : "denied";
  }
  if (authV2Required()) return "denied";
  const expected = process.env.MOBILE_SECRET?.trim();
  if (!expected) return options.legacyMissing ?? "denied";
  return secretsMatch(request.headers.get("x-mobile-secret"), expected) ? "allowed" : "denied";
}

export async function authorizeSmsRelay(request: Request, config = configuration()): Promise<Authorization> {
  const machine = request.headers.get("x-life-sms-token");
  if (machine !== null && authPilotEnabled()) {
    if (request.headers.has("origin") || request.headers.has("sec-fetch-site") || !token.test(machine)) return "denied";
    if (!config) return "unavailable";
    try {
      const [row] = await config.sql<{ authority: boolean; accepted: boolean }[]>`
        select * from life_auth.check_sms_machine(${config.authority}, ${digest(machine)})`;
      return row?.authority ? (row.accepted ? "allowed" : "denied") : "unavailable";
    } catch {
      return "unavailable";
    }
  }
  if (process.env.LIFE_SMS_AUTH_POLICY === "required") return "denied";
  const legacy = process.env.SMS_SECRET?.trim();
  return !legacy ? "unavailable" : secretsMatch(request.headers.get("x-sms-secret"), legacy) ? "allowed" : "denied";
}

export async function revokeV2WebSession(access: string | undefined, refresh: string | undefined) {
  if (!authPilotEnabled() || (!access && !refresh)) return true;
  const config = configuration();
  if (!config) return false;
  const accessDigest = access && token.test(access) ? digest(access) : null;
  const refreshDigest = refresh && token.test(refresh) ? digest(refresh) : null;
  try {
    const [row] = await config.sql<{ authority: boolean }[]>`
      select life_auth.revoke_app_web_session(${config.authority}, ${accessDigest}, ${refreshDigest}) as authority`;
    return Boolean(row?.authority);
  } catch {
    return false;
  }
}
