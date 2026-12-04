import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import { SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/auth";
import { V2_ACCESS_COOKIE, V2_REFRESH_COOKIE } from "@/lib/auth-v2.server";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

export function readSessionToken(): string | undefined {
  return getCookie(SESSION_COOKIE);
}

export function readV2SessionTokens() {
  return { access: getCookie(V2_ACCESS_COOKIE), refresh: getCookie(V2_REFRESH_COOKIE) };
}

export function clearV2SessionCookies() {
  const options = { ...cookieOptions, secure: true, sameSite: "strict" as const };
  deleteCookie(V2_ACCESS_COOKIE, options);
  deleteCookie(V2_REFRESH_COOKIE, options);
}

export function setSessionCookie(token: string): void {
  setCookie(SESSION_COOKIE, token, {
    ...cookieOptions,
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(): void {
  deleteCookie(SESSION_COOKIE, cookieOptions);
}
