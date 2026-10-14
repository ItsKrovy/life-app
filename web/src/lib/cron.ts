import { secretsMatch } from "@/lib/secrets";
import { DEFAULT_TIME_ZONE, nowInTimeZone } from "@/lib/timezone";

/** Full 08:00 hour in Mongolia: Vercel Hobby may invoke at any minute. */
export const CRON_WINDOW_START_MINUTE = 8 * 60;
export const CRON_WINDOW_END_MINUTE = 8 * 60 + 59;

export function cronSecret(): string {
  return (
    process.env.X_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim() || ""
  );
}

export function cronSecretFromRequest(request: Request): string | null {
  const header =
    request.headers.get("x-cron-secret") ??
    request.headers.get("x_cron_secret");
  const trimmed = header?.trim();
  if (trimmed) return trimmed;
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(\S+)/i.exec(auth.trim());
  return match?.[1] ?? null;
}

export function cronAuthorized(request: Request, expected = cronSecret()): boolean {
  if (!expected) return false;
  return secretsMatch(cronSecretFromRequest(request), expected);
}

/**
 * Morning window in `timeZone` (default Asia/Ulaanbaatar): 08:00 through 08:59
 * inclusive of the 08:59 minute, matching Vercel Hobby's hourly precision.
 */
export function isCronWindow(
  instant = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
): boolean {
  const local = nowInTimeZone(timeZone, instant);
  const minutes = local.getHours() * 60 + local.getMinutes();
  return (
    minutes >= CRON_WINDOW_START_MINUTE && minutes <= CRON_WINDOW_END_MINUTE
  );
}
