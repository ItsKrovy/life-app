import { projectSubscriptions } from "./projection";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { normalizeSubscriptionsData, type SubscriptionsData } from "./types";
import { exchangeRateService } from "@/lib/fx/repository";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { appendActionLogs } from "@/modules/spend/lib/action-log-blob";
import { fxRefreshActionLog } from "@/modules/spend/lib/action-log";
export const estimateBills = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SubscriptionsData) => normalizeSubscriptionsData(data))
  .handler(async ({ data }) => projectSubscriptions(data));

async function logFxRefresh(entry: ReturnType<typeof fxRefreshActionLog>) {
  try {
    await appendActionLogs([entry]);
  } catch (error) {
    console.error("Action log after manual FX refresh failed", error);
  }
}

export const refreshExchangeRates = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async () => {
    const now = new Date();
    const calendarDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE, now);
    try {
      const rates = await exchangeRateService.refresh(calendarDate, now);
      await logFxRefresh(
        fxRefreshActionLog({
          at: now.toISOString(),
          calendarDate,
          outcome: "ok",
          detail: `${rates.length} Golomt non-cash sell rates saved for ${calendarDate}.`,
        }),
      );
      return { ok: true as const };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const detail = `Manual FX refresh for ${calendarDate} failed: ${reason}. Last valid rates were retained.`;
      await logFxRefresh(
        fxRefreshActionLog({
          at: now.toISOString(),
          calendarDate,
          outcome: "failed",
          detail,
        }),
      );
      return { ok: false as const, error: detail };
    }
  });
