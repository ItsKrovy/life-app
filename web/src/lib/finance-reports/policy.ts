import type { ReportRun } from "./types";

export const MAX_ATTEMPTS = 8;
export const LEASE_MS = 5 * 60 * 1000;
// Keep a safety margin from Resend's 24-hour expiration.
export const PROVIDER_RETRY_MS = 23 * 60 * 60 * 1000;
export const AI_FALLBACK_MS = 24 * 60 * 60 * 1000;
export const terminal = (status: ReportRun["deliveryStatus"]) => ["accepted", "delivered", "bounced", "failed"].includes(status);

export function claimable(run: ReportRun, now: Date): boolean {
  return !terminal(run.deliveryStatus) && run.attempts < MAX_ATTEMPTS &&
    (!run.leaseUntil || Date.parse(run.leaseUntil) <= now.getTime()) &&
    (!run.nextAttemptAt || Date.parse(run.nextAttemptAt) <= now.getTime());
}
export function sendRequiresReconciliation(run: ReportRun, now: Date): boolean {
  return Boolean(run.firstSendAttemptAt && now.getTime() - Date.parse(run.firstSendAttemptAt) >= PROVIDER_RETRY_MS);
}
export function retryAt(run: ReportRun, now: Date): string | null {
  if (run.attempts >= MAX_ATTEMPTS) return null;
  // Daily recovery is the default SLA. Uncertain sends need an explicit retry
  // inside 23h; the daily dispatcher must never reset their provider window.
  return new Date(now.getTime() + Math.min(24, 2 ** run.attempts) * 60 * 60 * 1000).toISOString();
}
