import { createFileRoute } from "@tanstack/react-router";
import {
  cronAuthorized,
  cronSecret,
  isCronWindow,
} from "@/lib/cron";
import { isDatabaseConfigured } from "@/lib/db/storage";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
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

async function runCron(instant = new Date()) {
  if (!isDatabaseConfigured()) {
    return json({ error: "Database not configured" }, 503);
  }
  if (!isCronWindow(instant, DEFAULT_TIME_ZONE)) {
    return json({ error: "outside cron window" }, 403);
  }
  try {
    const spend = await loadSpendData();
    const cache = buildLifetimeCache(spend, instant, DEFAULT_TIME_ZONE);
    const updatedAt = await saveLifetimeCache(cache);
    return json({
      ok: true,
      updatedAt,
      calendarDate: cache.calendarDate,
      timeZone: cache.timeZone,
      achievementCount: cache.summary.achievements.length,
      earnedCount: cache.summary.achievements.filter((a) => a.earned).length,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save summary";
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
