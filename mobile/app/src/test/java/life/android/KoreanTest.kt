package life.android

import life.android.korean.*
import org.junit.Assert.*
import org.junit.Test
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.TimeUnit

class KoreanTest {
    private fun dashboard(settings: KoreanSettings = KoreanSettings(reminders = true), daily: KoreanActivity? = null, weekly: KoreanActivity? = null) = KoreanDashboard("fixture", 0, settings, dateKey = "2026-10-04", weekKey = "2026-09-28", daily = daily, weekly = weekly, weeklyAvailable = true, weeklyOpensAt = "2026-10-03T16:00:00Z", introducedCount = 3, completedLessons = 1, usage = 0, budget = 60000, nextDailyReminder = "2026-10-04T11:00:00Z", nextWeeklyReminder = "2026-10-04T11:00:00Z", serverTime = "2026-10-04T00:00:00Z")
    private fun activity(kind: String, key: String, status: String) = KoreanActivity("fixture", kind, key, "Asia/Ulaanbaatar", "2026-10-03T16:00:00Z", "2026-10-04T16:00:00Z", status, "openrouter/free")
    @Test fun learningApiUsesExistingMobileSecretHeaderAndSeparateContract() {
        val server = MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true,"activity":{"id":"saved","kind":"weekly","periodKey":"2026-09-28","timezone":"Asia/Ulaanbaatar","opensAt":"2026-10-03T16:00:00Z","expiresAt":"2026-10-04T16:00:00Z","status":"grading","model":"openrouter/free","sealedAt":"2026-10-04T11:00:00Z","readOnly":true}}"""))
            val result = KoreanApi(OkHttpClient()).operation(server.url("/").toString().trimEnd('/'), "fixture-secret", KoreanOperation("seal", activityId = "saved", revision = 2, key = "fixture-key", confirm = true))
            assertTrue(result.ok); assertTrue(result.activity!!.readOnly); assertEquals("grading", result.activity!!.status)
            val request = server.takeRequest(1, TimeUnit.SECONDS)!!
            assertEquals("/api/korean/operation", request.path); assertEquals("fixture-secret", request.getHeader("x-mobile-secret")); assertNull(request.getHeader("Cookie"))
            assertFalse(request.body.readUtf8().contains("fixture-secret"))
        } finally { server.shutdown() }
    }
    @Test fun deniedLearningApiPreservesSanitizedRecoveryMessage() {
        val server = MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"ok":false,"error":"Another client saved changes.","code":"conflict","status":409}"""))
            val result = KoreanApi().operation(server.url("/").toString(), "fixture", KoreanOperation("draft"))
            assertFalse(result.ok); assertEquals("conflict", result.code); assertEquals(409, result.status)
        } finally { server.shutdown() }
    }
    @Test fun coldAndWarmNotificationSectionsNormalizeToTheSameScreen() {
        assertEquals("daily", KoreanDestination.section("daily")); assertEquals("weekly", KoreanDestination.section("weekly")); assertEquals("daily", KoreanDestination.section(null)); assertEquals("daily", KoreanDestination.section("../../settings"))
    }
    @Test fun remindersUseLearningTimezoneAndSkipSyncedCompletion() {
        val now = Instant.parse("2026-10-04T00:00:00Z")
        val d = dashboard(daily = activity("daily", "2026-10-04", "completed"), weekly = activity("weekly", "2026-09-28", "completed"))
        val reminders = KoreanReminderPlan.candidates(d, now)
        assertFalse(reminders.any { it.section == "daily" && it.periodKey == "2026-10-04" })
        assertFalse(reminders.any { it.section == "weekly" && it.periodKey == "2026-09-28" })
        assertTrue(reminders.any { it.section == "weekly" && it.periodKey == "2026-10-05" })
    }
    @Test fun quietHoursNeverDeferAnOfficialExamIntoAnExpiredWindow() {
        val d = dashboard(KoreanSettings(reminders = true, dailyTime = "23:00", weeklyTime = "23:00"))
        val reminders = KoreanReminderPlan.candidates(d, Instant.parse("2026-10-04T00:00:00Z"))
        assertTrue(reminders.filter { it.section == "daily" }.all { it.at.atZone(ZoneId.of(d.settings.timezone)).hour == 8 })
        assertTrue(reminders.filter { it.section == "weekly" }.all { !KoreanReminderPlan.expired(it, d.settings, it.at) })
    }
    @Test fun daylightSavingAndPendingTimezoneFollowCivilBoundaries() {
        val s = KoreanSettings(reminders = true, timezone = "America/New_York", dailyTime = "02:30", quietStart = "00:00", quietEnd = "00:00")
        val result = KoreanReminderPlan.candidates(dashboard(s), Instant.parse("2026-03-08T05:00:00Z")).first { it.section == "daily" && it.periodKey == "2026-03-08" }
        assertEquals("2026-03-08T07:30:00Z", result.at.toString())
        val pending = s.copy(pendingTimezone = "Pacific/Honolulu", timezoneEffectiveAt = "2026-10-04T16:00:00Z")
        assertEquals("America/New_York", KoreanReminderPlan.effective(pending, Instant.parse("2026-10-04T15:59:00Z")).timezone)
        assertEquals("Pacific/Honolulu", KoreanReminderPlan.effective(pending, Instant.parse("2026-10-04T16:00:00Z")).timezone)
    }
}
