import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import { SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/auth";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

export function readSessionToken(): string | undefined {
  return getCookie(SESSION_COOKIE);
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
