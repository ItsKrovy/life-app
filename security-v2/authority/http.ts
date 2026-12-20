import type { IncomingMessage, ServerResponse } from "node:http";
import { AuthError, type Platform, type SessionTokens, type AuthAuthority } from "./auth.ts";

const bad = () => new AuthError(400, "invalid_request");

function cookie(request: IncomingMessage, name: string) {
  const pair = request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  return pair?.slice(name.length + 1) ?? "";
}

async function fields(request: IncomingMessage) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw bad();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 8192) {
      request.resume();
      throw new AuthError(413, "request_too_large");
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

export function stagingHandler(auth: AuthAuthority, port: number, assets: Assets = {}) {
  return authorityHandler(auth, [`http://localhost:${port}`, `http://127.0.0.1:${port}`], assets);
}

export function authorityHandler(auth: AuthAuthority, origins: readonly string[], assets: Assets = {}, production = false) {
  const hosts = new Map(origins.map(origin => [new URL(origin).host, origin]));
  const accessCookie = production ? "__Host-life-v2-access" : "__Host-life-staging-access";
  const refreshCookie = production ? "__Host-life-v2-refresh" : "__Host-life-staging-refresh";
  function cookies(response: ServerResponse, session?: Partial<SessionTokens>) {
    const suffix = "; Path=/; HttpOnly; Secure; SameSite=Strict";
    response.setHeader("Set-Cookie", [
      `${accessCookie}=${session?.access ?? ""}; Max-Age=${session ? 900 : 0}${suffix}`,
      `${refreshCookie}=${session?.refresh ?? ""}; Max-Age=${session?.refresh ? 604800 : 0}${suffix}`,
    ]);
  }
  return async (request: IncomingMessage, response: ServerResponse) => {
    securityHeaders(response);
    try {
      const origin = hosts.get(request.headers.host ?? "");
      if (!origin) throw new AuthError(403, "invalid_host");
      if (production) response.setHeader("Strict-Transport-Security", "max-age=31536000");
      const path = request.url ?? "";
      const asset = Object.hasOwn(assets, path) ? assets[path] : null;
      if (request.method === "GET" && asset) {
        response.writeHead(200, { "content-type": asset.contentType });
        response.end(asset.content);
        return;
      }
      const route = /^\/api\/(web|android|windows|tauri)\/([a-z/-]+)$/u.exec(path);
      if (!route || route[0] !== path || (!production && route[1] === "tauri")) throw new AuthError(404, "not_found");
      const platform = route[1] as Platform;
      const action = route[2];
      const isWeb = platform === "web";
      const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.authorization ?? "")?.[1] ?? "";
      const access = isWeb ? cookie(request, accessCookie) : bearer;
      if (!isWeb && (request.headers.origin || request.headers["sec-fetch-site"])) {
        throw new AuthError(403, "native_client_required");
      }
      if (request.method === "GET") {
        if (action === "status") return json(response, 200, { ...await auth.status(),
          ...(production && isWeb && { browserDevice: true }) });
        if (action === "vault") return json(response, 200, await auth.readVault(platform, access));
        if (isWeb && action === "vault/import") return json(response, 200, await auth.importAccount(access));
        if (action === "me") {
          const active = await auth.access(platform, access);
          return json(response, 200, {
            environment: auth.environment, device: active.device, platform, expiresAt: active.access_expires_at,
            serverTime: new Date(),
          });
        }
        if (isWeb && action === "devices") return json(response, 200, await auth.devices(access));
        if (isWeb && action === "owners") return json(response, 200, await auth.owners(access));
        if (isWeb && action === "machines") return json(response, 200, await auth.smsMachines(access));
        throw new AuthError(404, "not_found");
      }
      if (request.method !== "POST") throw new AuthError(405, "method_not_allowed");
      if (isWeb && request.headers.origin !== origin && (!production || !origins.includes(request.headers.origin ?? ""))) {
        throw new AuthError(403, "same_origin_required");
      }
      const field = await fields(request);
      if (!isWeb && action === "device/trust") {
        await auth.trustDevice(platform, field("refresh", 43), field("publicKey", 122), field("signature", 100));
        return json(response, 200, { ok: true });
      }
      if (action === "device/resume/start" || action === "device/forget/start") {
        return json(response, 200, await auth.trustedChallenge(platform, field("publicKey", 122), action === "device/forget/start"));
      }
      if (action === "device/resume/finish" || action === "device/forget/finish") {
        const result = await auth.trustedFinish(platform, field("challenge", 43), field("signature", 100), action === "device/forget/finish");
        if (isWeb) cookies(response, result.access ? { access: result.access } : undefined);
        return json(response, 200, isWeb ? { ok: true } : result);
      }
      if (action === "login/start") return json(response, 200, await auth.loginStart(platform, field("request")));
      if (action === "login/finish" || action === "session/refresh") {
        const publicKey = production && isWeb && action === "login/finish" && field("publicKey", 122, true);
        const browser = publicKey ? { publicKey, signature: field("signature", 100) } : undefined;
        const session = action === "login/finish"
          ? await auth.loginFinish(platform, field("challenge", 43), field("proof"), field("grant", 43, true), field("deviceGrant", 43, true), browser)
          : await auth.refresh(platform, isWeb ? cookie(request, refreshCookie) : field("refresh", 43));
        if (production && isWeb && action === "login/finish") {
          await auth.logout(platform, access, cookie(request, refreshCookie));
        }
        if (isWeb) cookies(response, browser ? { access: session.access } : session);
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
      if (platform === "android" && action === "google/renew") {
        return json(response, 200, await auth.renewGoogle(field("refresh", 43), field("grant", 43)));
      }
      if (isWeb) {
        if (action === "vault/create") {
          await auth.createVault(access, field("challenge", 43), field("proof"), {
            accountId: field("accountId", 36), revision: 1, wrappedKey: field("wrappedKey", 83),
            recoveryWrappedKey: field("recoveryWrappedKey", 83), verifier: field("verifier", 43),
          });
          return json(response, 200, { ok: true });
        }
        if (action === "register/start") return json(response, 200, await auth.registerStart(field("bootstrap", 43), field("request")));
        if (action === "register/finish") await auth.registerFinish(field("challenge", 43), field("record"));
        else if (action === "device/revoke") await auth.revokeDevice(access, field("device", 36));
        else if (action === "device/approve") {
          const selected = field("platform", 10);
          if (selected !== "android" && selected !== "windows" && selected !== "tauri") throw bad();
          return json(response, 200, { deviceGrant: await auth.approveDevice(access, selected) });
        }
        else if (action === "credential/start") {
          const recovery = field("recovery", 43, true);
          return json(response, 200, await auth.replacementStart(field("request"), recovery
            ? { recovery }
            : { access, challenge: field("challenge", 43), proof: field("proof") }));
        }
        else if (action === "credential/finish") {
          const wrappedKey = field("wrappedKey", 83, true);
          await auth.replacementFinish(field("challenge", 43), field("record"), field("nextRecovery", 43, true),
            wrappedKey ? { wrappedKey, approval: field("approval", 43), verifier: field("verifier", 43) } : undefined);
          cookies(response);
        }
        else if (action === "owner/revoke") await auth.revokeOwner(access, field("subject", 255));
        else if (action === "machine/issue") return json(response, 200, await auth.issueSmsMachine(access, field("label", 48)));
        else if (action === "machine/revoke") await auth.revokeMachine(access, field("id", 36));
        else if (action === "owner/pair") return json(response, 200, { pairingCode: await auth.pair(access, field("email", 254), field("label", 48)) });
        else throw new AuthError(404, "not_found");
        return json(response, 200, { ok: true });
      }
      throw new AuthError(404, "not_found");
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.status === 429) response.setHeader("Retry-After", "60");
        return json(response, error.status, { error: error.message });
      }
      // Keep vendor exceptions, protocol state, Google claims and input off the request log.
      return json(response, 503, { error: production ? "authority_unavailable" : "staging_unavailable" });
    }
  };
}
