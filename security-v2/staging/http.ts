import type { IncomingMessage, ServerResponse } from "node:http";
import { StageError, type Platform, type SessionTokens, type StagingAuth } from "./auth.ts";
import { stagingMarker } from "./profile.ts";

const accessCookie = "__Host-life-staging-access";
const refreshCookie = "__Host-life-staging-refresh";
const bad = () => new StageError(400, "invalid_request");

function cookie(request: IncomingMessage, name: string) {
  const pair = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  return pair?.slice(name.length + 1) ?? "";
}

function cookies(response: ServerResponse, session?: SessionTokens) {
  const suffix = "; Path=/; HttpOnly; Secure; SameSite=Strict";
  response.setHeader("Set-Cookie", [
    `${accessCookie}=${session?.access ?? ""}; Max-Age=${session ? 900 : 0}${suffix}`,
    `${refreshCookie}=${session?.refresh ?? ""}; Max-Age=${session ? 604800 : 0}${suffix}`,
  ]);
}

async function fields(request: IncomingMessage) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw bad();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 8192) {
      request.resume();
      throw new StageError(413, "request_too_large");
    }
    chunks.push(chunk);
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw bad();
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad();
  return (name: string, max = 360, optional = false) => {
    const value = body[name];
    if (optional && value === undefined) return "";
    if (typeof value !== "string" || value.length < 1 || value.length > max) throw bad();
    return value;
  };
}

function securityHeaders(response: ServerResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy",
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

export type Assets = Readonly<Record<string, { contentType: string; content: string }>>;

export function stagingHandler(auth: StagingAuth, port: number, assets: Assets = {}) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  return async (request: IncomingMessage, response: ServerResponse) => {
    securityHeaders(response);
    try {
      const host = request.headers.host;
      if (!host || !hosts.has(host)) throw new StageError(403, "local_origin_required");
      const path = request.url ?? "";
      const asset = Object.hasOwn(assets, path) ? assets[path] : null;
      if (request.method === "GET" && asset) {
        response.writeHead(200, { "content-type": asset.contentType });
        response.end(asset.content);
        return;
      }
      const route = /^\/api\/(web|android|windows)\/([a-z/-]+)$/u.exec(path);
      if (!route || route[0] !== path) throw new StageError(404, "not_found");
      const platform = route[1] as Platform;
      const action = route[2];
      const isWeb = platform === "web";
      const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.authorization ?? "")?.[1] ?? "";
      const access = isWeb ? cookie(request, accessCookie) : bearer;
      if (!isWeb && (request.headers.origin || request.headers["sec-fetch-site"])) {
        throw new StageError(403, "native_client_required");
      }
      if (request.method === "GET") {
        if (action === "status") return json(response, 200, await auth.status());
        if (action === "me") {
          const active = await auth.access(platform, access);
          return json(response, 200, { environment: stagingMarker, device: active.device, platform });
        }
        if (isWeb && action === "devices") return json(response, 200, await auth.devices(access));
        if (isWeb && action === "owners") return json(response, 200, await auth.owners(access));
        throw new StageError(404, "not_found");
      }
      if (request.method !== "POST") throw new StageError(405, "method_not_allowed");
      if (isWeb && request.headers.origin !== `http://${host}`) throw new StageError(403, "same_origin_required");
      const field = await fields(request);
      if (action === "login/start") return json(response, 200, await auth.loginStart(platform, field("request")));
      if (action === "login/finish" || action === "session/refresh") {
        const session = action === "login/finish"
          ? await auth.loginFinish(platform, field("challenge", 43), field("proof"), field("grant", 43, true))
          : await auth.refresh(platform, isWeb ? cookie(request, refreshCookie) : field("refresh", 43));
        if (isWeb) cookies(response, session);
        return json(response, 200, isWeb ? { ok: true } : session);
      }
      if (action === "session/logout") {
        await auth.logout(platform, access, isWeb ? cookie(request, refreshCookie) : field("refresh", 43, true));
        if (isWeb) cookies(response);
        return json(response, 200, { ok: true });
      }
      if (platform === "android" && action === "google/start") return json(response, 200, await auth.googleStart(field("pairingCode", 43, true)));
      if (platform === "android" && action === "google/finish") {
        return json(response, 200, await auth.googleFinish(field("nonce", 43), field("idToken", 6000)));
      }
      if (isWeb) {
        if (action === "register/start") return json(response, 200, await auth.registerStart(field("bootstrap", 43), field("request")));
        if (action === "register/finish") await auth.registerFinish(field("challenge", 43), field("record"));
        else if (action === "device/revoke") await auth.revokeDevice(access, field("device", 36));
        else if (action === "owner/revoke") await auth.revokeOwner(access, field("subject", 255));
        else if (action === "owner/pair") return json(response, 200, { pairingCode: await auth.pair(access, field("email", 254), field("label", 48)) });
        else throw new StageError(404, "not_found");
        return json(response, 200, { ok: true });
      }
      throw new StageError(404, "not_found");
    } catch (error) {
      if (error instanceof StageError) {
        if (error.status === 429) response.setHeader("Retry-After", "60");
        return json(response, error.status, { error: error.message });
      }
      // Keep vendor exceptions, protocol state, Google claims and input off the request log.
      return json(response, 503, { error: "staging_unavailable" });
    }
  };
}
