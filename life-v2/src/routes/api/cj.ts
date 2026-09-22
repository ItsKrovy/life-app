import { exchangeRateService } from "@/lib/fx/repository";
import { createFileRoute } from "@tanstack/react-router";
import { cronAuthorized, cronSecret, isCronWindow } from "@/lib/cron";
import { isDatabaseConfigured } from "@/lib/db/storage";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { cronActionLog, liveCycleId } from "@/modules/spend/lib/action-log";
import { appendActionLogs } from "@/modules/spend/lib/action-log-blob";
import { buildLifetimeCache } from "@/modules/spend/lib/lifetime-cache";
import { loadSpendData } from "@/modules/spend/lib/spend-blob";
import { saveLifetimeCache } from "@/modules/spend/lib/summary-blob";

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

function authorize(request: Request): Response | null {
  const expected = cronSecret();
  if (!expected) {
    return json({ error: "X_CRON_SECRET not set" }, 503);
  }
  if (!cronAuthorized(request, expected)) {
    return json({ error: "unauthorized" }, 401);
  }
  return null;
}

async function logCron(entry: ReturnType<typeof cronActionLog>) {
  try {
    await appendActionLogs([entry]);
  } catch (error) {
    console.error("Action log after cron failed", error);
  }
}

async function runCron(instant = new Date()) {
  if (!isDatabaseConfigured()) {
    return json({ error: "Database not configured" }, 503);
  }
  if (!isCronWindow(instant, DEFAULT_TIME_ZONE)) {
    await logCron(
      cronActionLog({
        at: instant.toISOString(),
        calendarDate: calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant),
        cycleId: null,
        outcome: "skipped",
        detail: "Outside 00:00–00:10 Mongolia window",
      }),
    );
    return json({ error: "outside cron window" }, 403);
  }
  let fxError: string | null = null;
  const rateDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant);
  try {
    await exchangeRateService.refresh(rateDate, instant);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fxError = `FX refresh for ${rateDate} failed: ${reason}. Last valid rates were retained; the nightly summary was still updated.`;
    console.error(
      "Daily Golomt refresh failed; retaining last valid rates",
      error,
    );
  }
  try {
    const spend = await loadSpendData();
    const cache = buildLifetimeCache(spend, instant, DEFAULT_TIME_ZONE);
    const updatedAt = await saveLifetimeCache(cache);
    const earnedCount = cache.summary.achievements.filter(
      (a) => a.earned,
    ).length;
    await logCron(
      cronActionLog({
        at: instant.toISOString(),
        calendarDate: cache.calendarDate,
        cycleId: liveCycleId(spend),
        outcome: fxError ? "failed" : "ok",
        detail: fxError ?? `${earnedCount} achievements earned; FX refreshed`,
        title: fxError ? "Exchange rate refresh failed" : undefined,
        achievementCount: cache.summary.achievements.length,
        earnedCount,
      }),
    );
    return json(
      {
        ok: !fxError,
        fxError,
        updatedAt,
        calendarDate: cache.calendarDate,
        timeZone: cache.timeZone,
        achievementCount: cache.summary.achievements.length,
        earnedCount,
      },
      fxError ? 502 : 200,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save summary";
    await logCron(
      cronActionLog({
        at: instant.toISOString(),
        calendarDate: calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant),
        cycleId: null,
        outcome: "failed",
        detail: message,
      }),
    );
    return json({ error: message }, 500);
  }
}

export const Route = createFileRoute("/api/cj")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const denied = authorize(request);
        if (denied) return denied;
        return runCron();
      },
    },
  },
});
