import {
  deleteExpiredExchangeRates,
  exchangeRateService,
} from "@/lib/fx/repository";
import { createFileRoute } from "@tanstack/react-router";
import { cronAuthorized, cronSecret, isCronWindow } from "@/lib/cron";
import { isDatabaseConfigured } from "@/lib/db/storage";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { cronActionLog, liveCycleId } from "@/modules/spend/lib/action-log";
import { appendActionLogs } from "@/modules/spend/lib/action-log-blob";
import { buildLifetimeCache } from "@/modules/spend/lib/lifetime-cache";
import { loadSpendData, saveDailyBankBalance } from "@/modules/spend/lib/spend-blob";
import { checkSteamWishlist } from "@/modules/spend/lib/steam-wishlist.server";
import { saveLifetimeCache } from "@/modules/spend/lib/summary-blob";
import { accrueSavedPlannerInterest } from "@/modules/savings/lib/planner-blob";
import { completedBankDate } from "@/modules/savings/lib/nightly-interest";
import { queueTrackingReminder } from "@/modules/life-inbox/lib/tracking.server";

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
        detail: "08:00-08:59 Монголын цонхны гадна",
      }),
    );
    return json({ error: "outside cron window" }, 403);
  }
  let fxError: string | null = null;
  let cleanupError: string | null = null;
  let savingsError: string | null = null;
  let balanceError: string | null = null;
  let steamError: string | null = null;
  let trackingReminderError: string | null = null;
  let trackingReminder: string | null = null;
  let balanceStatus: string | null = null;
  let deletedRateCount = 0;
  let retentionCutoff: string | null = null;
  const rateDate = calendarDateInTimeZone(DEFAULT_TIME_ZONE, instant);
  const interestDate = completedBankDate(rateDate);
  let savingsInterest: Awaited<ReturnType<typeof accrueSavedPlannerInterest>> | null = null;
  try {
    await exchangeRateService.refresh(rateDate, instant);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fxError = `FX refresh for ${rateDate} failed: ${reason}. The failed refresh did not overwrite saved rates.`;
    console.error(
      "Daily TDB refresh failed; retaining last valid rates",
      error,
    );
  }
  // Publish wishlist updates after the morning rates are saved for Android.
  const steamCheck = checkSteamWishlist(instant).catch((error: unknown) => {
    steamError = `Steam wishlist check failed: ${error instanceof Error ? error.message : String(error)}.`;
    console.error("Steam wishlist check failed", error);
    return null;
  });
  try {
    trackingReminder = await queueTrackingReminder(instant);
  } catch (error) {
    trackingReminderError = "Tracking reminder check failed.";
    console.error(trackingReminderError, error);
  }
  try {
    const cleanup = await deleteExpiredExchangeRates(rateDate);
    deletedRateCount = cleanup.deletedCount;
    retentionCutoff = cleanup.cutoff;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    cleanupError = `Exchange-rate cleanup failed: ${reason}. Existing rate history was retained.`;
    console.error("Deleting expired exchange rates failed", error);
  }
  try {
    savingsInterest = await accrueSavedPlannerInterest(interestDate, instant);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    savingsError = `Savings interest accrual for ${interestDate} failed: ${reason}.`;
    console.error("Saving daily interest failed", error);
  }
  try {
    balanceStatus = (await saveDailyBankBalance(interestDate, instant)).status;
  } catch (error) {
    balanceError = `Daily bank balance for ${interestDate} failed: ${error instanceof Error ? error.message : String(error)}.`;
    console.error("Saving daily bank balance failed", error);
  }
  const steam = await steamCheck;
  if (steam?.unavailable) steamError = `Steam did not return ${steam.unavailable} wishlist game(s). Previous offers were retained.`;
  try {
    const spend = await loadSpendData();
    const cache = buildLifetimeCache(spend, instant, DEFAULT_TIME_ZONE);
    const updatedAt = await saveLifetimeCache(cache);
    const earnedCount = cache.summary.achievements.filter(
      (a) => a.earned,
    ).length;
    const maintenanceErrors = [fxError, cleanupError, savingsError, balanceError, steamError, trackingReminderError].filter(Boolean);
    const cleanupDetail = cleanupError
      ? null
      : `${deletedRateCount} exchange-rate row${deletedRateCount === 1 ? "" : "s"} older than ${retentionCutoff} deleted`;
    const failed = maintenanceErrors.length > 0;
    await logCron(
      cronActionLog({
        at: instant.toISOString(),
        calendarDate: cache.calendarDate,
        cycleId: liveCycleId(spend),
        outcome: failed ? "failed" : "ok",
        detail: failed
          ? `${maintenanceErrors.join(" ")} Өглөөний товч мэдээ шинэчлэгдсэн хэвээр байна${cleanupDetail ? `; ${cleanupDetail}` : ""}.`
          : `${earnedCount} олсон амжилт; FX шинэчилсэн; ${cleanupDetail}; хадгаламжийн хүү ${savingsInterest?.status ?? "unavailable"}; банкны үлдэгдэл ${balanceStatus}; Steam хүсэлт жагсаалтыг шалгасан ${steam?.checked ?? 0}`,
        title:
          fxError && cleanupError
            ? "Өглөөний валютын ханшийг хадгалах ажил бүтэлгүйтлээ"
            : fxError
              ? "Валютын ханшийн шинэчлэл бүтэлгүйтлээ"
              : cleanupError
                ? "Валютын ханшийн цэвэрлэгээ бүтэлгүйтсэн"
                : balanceError
                  ? "Өдөр тутмын банкны тэнцлийн зураг бүтэлгүйтсэн"
                : undefined,
        achievementCount: cache.summary.achievements.length,
        earnedCount,
      }),
    );
    return json(
      {
        ok: !failed,
        fxError,
        cleanupError,
        savingsError,
        savingsInterest,
        balanceError,
        balanceStatus,
        balanceDate: interestDate,
        steam,
        steamError,
        trackingReminder,
        trackingReminderError,
        deletedRateCount,
        retentionCutoff,
        updatedAt,
        calendarDate: cache.calendarDate,
        timeZone: cache.timeZone,
        achievementCount: cache.summary.achievements.length,
        earnedCount,
      },
      failed ? 502 : 200,
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Дүгнэлтийг хадгалах боломжгүй боллоо";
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
