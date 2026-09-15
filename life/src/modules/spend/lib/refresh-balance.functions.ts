import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { isPusherConfigured } from "@/lib/pusher";
import { publishRefreshBalance } from "./realtime";
import { loadSpendData } from "./spend-blob";

export type RefreshBalanceResult =
  | { ok: true; sender: string }
  | { ok: false; error: string; sender?: string };

export const requestBalanceRefresh = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { sender?: string } | undefined) => ({
    sender: typeof data?.sender === "string" ? data.sender.trim() : "",
  }))
  .handler(async ({ data }): Promise<RefreshBalanceResult> => {
    if (!isPusherConfigured()) {
      return {
        ok: false,
        error: "Realtime is not configured — the phone cannot be reached",
      };
    }
    const spend = await loadSpendData();
    const sender = data.sender || spend.settings.smsSender?.trim() || "";
    const sent = await publishRefreshBalance(sender);
    if (!sent) {
      return {
        ok: false,
        error: "Could not ping the phone",
        sender,
      };
    }
    return { ok: true, sender };
  });
