import { createServerFn } from "@tanstack/react-start";
import {
  isAuthEnabled,
  passwordMatches,
  verifySessionToken,
  createSessionToken,
} from "@/lib/auth";
import {
  clearSessionCookie,
  readSessionToken,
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
      return { ok: true };
    }

    const input = data.password ?? "";
    if (!input.trim()) {
      return { ok: false, error: "Нууц үгээ оруулна уу." };
    }

    const ok = await passwordMatches(input);
    if (!ok) {
      return { ok: false, error: "Нууц үг буруу байна." };
    }

    const token = await createSessionToken(input.trim());
    setSessionCookie(token);
    return { ok: true };
  });

export const logout = createServerFn({ method: "POST" }).handler(async () => {
  clearSessionCookie();
});

export const getAuthStatus = createServerFn({ method: "GET" }).handler(
  async () => {
    const enabled = isAuthEnabled();
    if (!enabled) {
      return { enabled: false, authenticated: true };
    }
    const token = readSessionToken();
    const authenticated = await verifySessionToken(token);
    return { enabled, authenticated };
  }
);
