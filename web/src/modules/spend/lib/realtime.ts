import { loadSubscriptionsData } from "@/modules/subscriptions/lib/blob";
import {
  isPusherConfigured,
  pusherAppKey,
  pusherCluster,
  triggerPusher,
} from "@/lib/pusher";
import { nowInTimeZone } from "@/lib/timezone";
import type { PlannerSettings } from "@/modules/savings/lib/defaults";
import { normalizeAppData } from "./appData";
import { buildMobileSnapshot, buildRealtimePayload } from "./mobile-snapshot";
import { isRecoveryIncome, type AppData, type Expense } from "../types";

export const SPEND_PUSHER_CHANNEL = "spend";
export const SPEND_PUSHER_EVENT = "expense-added";
export const SPEND_PUSHER_REFRESH_EVENT = "refresh-balance";
const MAX_PUSHER_ADDED_EXPENSES = 20;
/** Pusher rejects event bodies over 10KB (10240 bytes) with a 413. */
const PUSHER_BODY_LIMIT = 10_240;

export function realtimePublicConfig() {
  return {
    enabled: isPusherConfigured(),
    key: pusherAppKey() || null,
    cluster: pusherCluster() || null,
    channel: SPEND_PUSHER_CHANNEL,
    event: SPEND_PUSHER_EVENT,
    refreshEvent: SPEND_PUSHER_REFRESH_EVENT,
  };
}

export type RefreshBalancePayload = {
  sender: string;
  requestedAt: string;
};

export async function publishRefreshBalance(sender = ""): Promise<boolean> {
  const payload: RefreshBalancePayload = {
    sender: sender.trim(),
    requestedAt: new Date().toISOString(),
  };
  try {
    const sent = await triggerPusher(
      SPEND_PUSHER_CHANNEL,
      SPEND_PUSHER_REFRESH_EVENT,
      payload,
    );
    if (!sent) console.error("Pusher refresh-balance failed");
    return sent;
  } catch (error) {
    console.error("Pusher refresh-balance failed", error);
    return false;
  }
}

export async function publishExpenseAdded(
  spend: AppData,
  opts?: {
    addedExpenses?: Expense[];
    savings?: PlannerSettings | null;
    now?: Date;
  },
): Promise<boolean> {
  const instant = new Date();
  const snapshot = buildMobileSnapshot({
    spend,
    subscriptions: await loadSubscriptionsData().catch(() => undefined),
    savings: opts?.savings,
    now: opts?.now ?? nowInTimeZone(undefined, instant),
    generatedAt: instant,
    addedExpenses: opts?.addedExpenses,
  });
  const realtime = realtimePublicConfig();
  const payload = {
    ...buildRealtimePayload(snapshot, opts?.addedExpenses),
    realtime,
  };
  const bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (bytes > PUSHER_BODY_LIMIT) {
    console.error(
      `Pusher ${SPEND_PUSHER_EVENT} payload is ${bytes} bytes (limit ${PUSHER_BODY_LIMIT}) — event would be rejected`,
    );
    return false;
  }
  try {
    const sent = await triggerPusher(
      SPEND_PUSHER_CHANNEL,
      SPEND_PUSHER_EVENT,
      payload,
    );
    if (!sent) console.error("Pusher expense-added failed");
    return sent;
  } catch (error) {
    console.error("Pusher expense-added failed", error);
    return false;
  }
}

function isSpendLike(value: unknown): value is { expenses: unknown[] } {
  return Boolean(
    value &&
    typeof value === "object" &&
    Array.isArray((value as { expenses?: unknown }).expenses),
  );
}

/** Expenses in `next` whose ids are not in `previous`. Newest-first documents keep that order. */
export function expensesAddedSince(
  previous: { expenses?: Array<{ id: string }> } | null | undefined,
  next: { expenses?: Expense[] } | null | undefined,
): Expense[] {
  const nextExpenses = next?.expenses ?? [];
  if (nextExpenses.length === 0) return [];
  const prevIds = new Set(
    (previous?.expenses ?? []).map((expense) => expense.id),
  );
  return nextExpenses.filter((expense) => !isRecoveryIncome(expense) && !prevIds.has(expense.id));
}

/**
 * After a spend document save, publish `expense-added` when new rows appeared.
 * Used by the web add-expense form (saveJsonBlob) so Android sees manual adds live.
 */
export async function publishSpendIfNewExpenses(
  previous: unknown,
  next: unknown,
): Promise<boolean> {
  if (!isSpendLike(next)) return false;
  const nextData = normalizeAppData(next);
  const prevData = isSpendLike(previous) ? normalizeAppData(previous) : null;
  const added = expensesAddedSince(prevData, nextData).slice(
    0,
    MAX_PUSHER_ADDED_EXPENSES,
  );
  if (added.length === 0) return false;
  let savings: PlannerSettings | null = null;
  try {
    const { loadPlannerSettings } =
      await import("@/modules/savings/lib/planner-blob");
    savings = await loadPlannerSettings();
  } catch {
    savings = null;
  }
  return publishExpenseAdded(nextData, { addedExpenses: added, savings });
}
