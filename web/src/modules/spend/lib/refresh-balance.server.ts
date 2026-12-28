import { switchSender } from "./bank-switch";
import { isPusherConfigured } from "@/lib/pusher";
import { balanceRefreshLog, liveCycleId } from "./action-log";
import { appendActionLogs } from "./action-log-blob";
import { publishRefreshBalance } from "./realtime";
import { loadSpendData } from "./spend-blob";

export type RefreshBalanceResult =
  | { ok: true; sender: string }
  | { ok: false; error: string; sender?: string };

export async function refreshFromPhone(requestedSender = ""): Promise<RefreshBalanceResult> {
  if (!isPusherConfigured()) {
    return {
      ok: false,
      error: "Realtime is not configured — the phone cannot be reached",
    };
  }
  const spend = await loadSpendData();
  const sender = switchSender(spend)?.trim() || requestedSender;
  const sent = await publishRefreshBalance();
  const at = new Date().toISOString();
  try {
    await appendActionLogs([
      balanceRefreshLog({
        at,
        cycleId: liveCycleId(spend),
        sender,
        ok: sent,
        error: sent ? undefined : "Could not ping the phone",
      }),
    ]);
  } catch (error) {
    console.error("Action log after balance refresh failed", error);
  }
  if (!sent) {
    return {
      ok: false,
      error: "Could not ping the phone",
      sender,
    };
  }
  return { ok: true, sender };
}
