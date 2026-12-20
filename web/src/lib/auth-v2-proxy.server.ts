import { authPilotEnabled, readAuthCookie, verifyV2Access, V2_ACCESS_COOKIE, V2_REFRESH_COOKIE } from "./auth-v2.server";
import { SESSION_COOKIE } from "./auth";
import { safeInternalPath } from "./safe-path";

const getActions = new Set(["status", "me", "owners", "devices", "machines"]);
const postActions = new Set([
  "register/start", "register/finish", "login/start", "login/finish", "session/refresh", "session/logout",
  "credential/start", "credential/finish", "owner/pair", "owner/revoke", "device/approve", "device/revoke",
  "machine/issue", "machine/revoke",
]);
const assetTypes = new Map([
  ["portal", "text/html; charset=utf-8"],
  ["portal.js", "application/javascript; charset=utf-8"],
  ["portal.css", "text/css; charset=utf-8"],
]);

const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const denied = (status: number, error: string) => Response.json({ error }, { status, headers: noStore });
const unavailable = () => denied(503, "authority_unavailable");

function httpsOrigin(value = "") {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" || parsed.origin !== value) throw new Error("Invalid issuer origin");
  return parsed.origin;
}

export async function readLimitedBody(request: Request, maxBytes = 8192) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return { status: 400 } as const;
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 } as const;
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { body: bytes.subarray(0, offset) } as const;
      if (offset + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => {});
        return { status: 413 } as const;
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function proxySecurityV2(request: Request, action: string, forward: typeof fetch = fetch) {
  if (!authPilotEnabled()) return denied(404, "not_found");
  if (request.method === "GET" && action === "app-session") {
    // The issuer may accept a session the hub cannot verify. Never redirect in a loop.
    const access = readAuthCookie(request, V2_ACCESS_COOKIE);
    const result = access ? await verifyV2Access(access, "web") : "denied";
    if (result === "unavailable") return unavailable();
    return result === "allowed" ? new Response(null, { status: 204, headers: noStore }) : denied(401, "authentication_failed");
  }
  const post = request.method === "POST";
  const asset = !post && assetTypes.get(action);
  if (!asset && !(post ? postActions : getActions).has(action)) return denied(404, "not_found");
  try {
    const issuer = httpsOrigin(process.env.LIFE_AUTH_V2_ISSUER_ORIGIN);
    const web = httpsOrigin(process.env.LIFE_AUTH_V2_WEB_ORIGIN);
    if (issuer === web) return unavailable();
    if (post && request.headers.get("origin") !== web) return denied(403, "same_origin_required");
    const headers = new Headers();
    const cookies: string[] = [];
    for (const name of [V2_ACCESS_COOKIE, V2_REFRESH_COOKIE]) {
      const value = readAuthCookie(request, name);
      if (value !== undefined && /^[A-Za-z0-9_-]{43}$/u.test(value)) cookies.push(name + "=" + value);
    }
    if (cookies.length) headers.set("Cookie", cookies.join("; "));
    let body: Uint8Array<ArrayBuffer> | undefined;
    if (post) {
      const input = await readLimitedBody(request);
      if (input.status) return denied(input.status, input.status === 413 ? "request_too_large" : "invalid_request");
      body = input.body;
      headers.set("Origin", web);
      headers.set("Content-Type", "application/json");
    }
    const upstream = await forward(issuer + (asset ? "/" : "/api/web/") + action, {
      method: request.method, headers, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000),
    });
    if (upstream.status >= 500) return unavailable();
    if (upstream.ok && upstream.headers.get("content-type")?.split(";")[0] !==
      (asset ? asset.split(";")[0] : "application/json")) return unavailable();
    const responseHeaders = new Headers(noStore);
    responseHeaders.set("Referrer-Policy", "no-referrer");
    responseHeaders.set("Content-Type", asset || "application/json; charset=utf-8");
    responseHeaders.set("Content-Security-Policy",
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (upstream.status === 429) responseHeaders.set("Retry-After", "60");
    if (upstream.ok && action === "portal") {
      // The issuer and hub ship independently. The hub owns its return path,
      // even when the issuer's account screen hides the app link.
      const from = new URL(request.url).searchParams.get("from");
      const target = from === null ? "" : encodeURIComponent(safeInternalPath(from) ?? "/");
      const script = '<script defer src="/portal-return.js" data-return="' + target + '"></script>';
      const html = (await upstream.text()).replace("</head>", script + "</head>");
      return new Response(html, { headers: responseHeaders });
    }
    if (upstream.ok && post) {
      for (const sent of upstream.headers.getSetCookie()) {
        const pair = sent.split(";")[0];
        const match = /^(__Host-life-v2-(?:access|refresh))=([A-Za-z0-9_-]{43})?$/u.exec(pair);
        if (!match) continue;
        const maxAge = !match[2] ? 0 : match[1] === V2_ACCESS_COOKIE ? 900 : 604800;
        responseHeaders.append("Set-Cookie", `${pair}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
      }
      if (action === "login/finish") {
        responseHeaders.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
      }
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return unavailable();
  }
}
