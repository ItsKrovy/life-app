import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import {
  isAuthEnabled,
  passwordMatches,
  createSessionToken,
} from "@/lib/auth";
import { authPilotEnabled, authorizeWeb, revokeV2WebSession, webProtectionEnabled } from "@/lib/auth-v2.server";
import {
  clearSessionCookie,
  clearV2SessionCookies,
  readSessionToken,
  readV2SessionTokens,
  setSessionCookie,
} from "@/lib/session.server";

export type LoginResult = { ok: true } | { ok: false; error: string };

export const login = createServerFn({ method: "POST" })
  .validator((data: { password: string }) => {
    if (!data || typeof data.password !== "string") {
      throw new Error("Нууц үгийн хүсэлт буруу байна.");
    }
    return { password: data.password };
  })
  .handler(async ({ data }): Promise<LoginResult> => {
    if (!isAuthEnabled()) {
      return authPilotEnabled() ? { ok: false, error: "Нэвтрэх боломжгүй байна." } : { ok: true };
    }

    const input = data.password ?? "";
    if (!input.trim()) {
      return { ok: false, error: "Нууц үгээ оруулна уу." };
    }

    const ok = await passwordMatches(input);
    if (!ok) {
      return { ok: false, error: "Нууц үг буруу байна." };
    }

    const { access, refresh } = readV2SessionTokens();
    if (access !== undefined || refresh !== undefined) {
      if (authPilotEnabled()) {
        const request = getRequest();
        if (request.headers.get("origin") !== new URL(request.url).origin) throw new Error("Unauthorized");
        if (!await revokeV2WebSession(access, refresh)) throw new Error("Unable to revoke session");
      }
      clearV2SessionCookies();
    }
    const token = await createSessionToken(input.trim());
    setSessionCookie(token);
    return { ok: true };
  });

export const logout = createServerFn({ method: "POST" }).handler(async () => {
  const { access, refresh } = readV2SessionTokens();
  if (access !== undefined || refresh !== undefined) {
    if (authPilotEnabled()) {
      const request = getRequest();
      if (request.headers.get("origin") !== new URL(request.url).origin) throw new Error("Unauthorized");
      if (!await revokeV2WebSession(access, refresh)) throw new Error("Unable to revoke session");
    }
    clearV2SessionCookies();
  }
  clearSessionCookie();
});

export const getAuthStatus = createServerFn({ method: "GET" }).handler(
  async () => {
    const enabled = webProtectionEnabled();
    if (!enabled) {
      return { enabled: false, authenticated: true };
    }
    const authenticated = await authorizeWeb(readSessionToken(), readV2SessionTokens().access) === "allowed";
    return { enabled, authenticated };
  }
);
