/**
 * Simple password gate for a personal app.
 * Session cookie is a SHA-256 of APP_PASSWORD (httpOnly).
 * If APP_PASSWORD is unset, auth is disabled (open access).
 */

export const SESSION_COOKIE = "life_session";
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

export function isAuthEnabled(): boolean {
  return Boolean(process.env.APP_PASSWORD?.trim());
}

export function getAppPassword(): string {
  return process.env.APP_PASSWORD?.trim() ?? "";
}

function bufferToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Deterministic session token derived from the app password (Edge + Node). */
export async function createSessionToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`mnt-session-v1:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return bufferToHex(hash);
}

export async function expectedSessionToken(): Promise<string | null> {
  const password = getAppPassword();
  if (!password) return null;
  return createSessionToken(password);
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<boolean> {
  if (!isAuthEnabled()) return true;
  if (!token) return false;
  const expected = await expectedSessionToken();
  if (!expected) return true;
  if (token.length !== expected.length) return false;
  // constant-time-ish compare
  let mismatch = 0;
  for (let i = 0; i < token.length; i++) {
    mismatch |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function passwordMatches(input: string): Promise<boolean> {
  const expected = getAppPassword();
  if (!expected) return true;
  if (input.length !== expected.length) {
    // still hash both sides path to avoid trivial timing on length alone for short inputs
  }
  const a = await createSessionToken(input);
  const b = await createSessionToken(expected);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
