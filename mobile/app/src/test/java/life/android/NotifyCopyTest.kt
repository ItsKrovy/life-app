package life.android

import life.android.data.BankTransaction
import life.android.data.Expense
import life.android.data.FALLBACK_CATEGORIES
import life.android.data.LifeJson
import life.android.data.Leftover
import life.android.data.MobileSnapshot
import life.android.data.NotifyCopy
import life.android.data.NotifyTone
import life.android.data.SpendSnapshot
import life.android.data.Survival
import life.android.data.HeaterSchedule
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotifyCopyTest {
    private fun snap(
        today: Double = 10_000.0,
        limit: Double = 32_258.0,
        can: Double? = 12_000.0,
        covered: Boolean = false,
        remaining: Double = 600_000.0,
        mute: Boolean = false,
    ) = MobileSnapshot(
        ok = true,
        version = 1,
        generatedAt = "2026-08-16T12:00:00Z",
        currency = "MNT",
        spend = SpendSnapshot(
            currency = "MNT",
            dailyLimit = limit,
            hasHardLimit = limit > 0,
            todayTotal = today,
            weekTotal = 99_999.0,
            canSpend = can,
            todayCovered = covered,
            muteWarnings = mute,
            leftover = can?.let { Leftover(it, 412_000.0, today, 16, limit) },
            survival = Survival(
                status = "active",
                daysLeft = 16,
                remaining = remaining,
                dailySurvival = 37_500.0,
                spendable = 1_000_000.0,
                spentThisCycle = today,
            ),
            latestExpense = Expense(
                id = "exp-1",
                amount = today,
                category = "food",
                note = "lunch",
                date = "2026-08-16",
                createdAt = "2026-08-16T03:00:00.000Z",
            ),
            categories = FALLBACK_CATEGORIES,
        ),
    )

    @Test
    fun collapsedTitleIsTodaySpentOnly() {
        val board = NotifyCopy.dashboard(snap())
        assertEquals("₮10,000", board.spent)
        assertEquals("₮32,258", board.limit)
        assertEquals("₮22,258 үлдсэн", board.delta)
        assertEquals(NotifyTone.Good, board.deltaTone)
        assertEquals("₮12,000", board.canSpend)
        assertEquals("16 хоног", board.daysLeft)
        assertFalse(board.overspend)
    }

    @Test
    fun disablingTrackingKeepsTheExistingDashboardAmounts() {
        val enabled = snap()
        val disabled = enabled.copy(spend = enabled.spend.copy(trackingEnabled = false))
        val board = NotifyCopy.dashboard(disabled)
        assertTrue(board.trackingDisabled)
        assertFalse(NotifyCopy.dashboard(enabled).trackingDisabled)
        assertEquals(NotifyCopy.dashboard(enabled).copy(trackingDisabled = true), board)
    }

    @Test
    fun overspendIsRedAndSigned() {
        val board = NotifyCopy.dashboard(snap(today = 20_000.0, limit = 15_000.0))
        assertEquals("₮20,000", board.spent)
        assertEquals("₮15,000", board.limit)
        assertEquals("-₮5,000 хэтэрсэн", board.delta)
        assertEquals(NotifyTone.Bad, board.deltaTone)
        assertTrue(board.overspend)
    }

    @Test
    fun leftoverCoverIsAmberNotHardOverspend() {
        val board = NotifyCopy.dashboard(snap(today = 20_000.0, limit = 15_000.0, covered = true))
        assertTrue(board.delta!!.contains("илүүдэл нөхнө"))
        assertEquals(NotifyTone.Warn, board.deltaTone)
        assertFalse(board.overspend)
    }

    @Test
    fun dropsWeekSurviveAndWishCopy() {
        val board = NotifyCopy.dashboard(snap())
        val blob = listOfNotNull(
            board.spent, board.limit, board.delta, board.canSpend,
            board.remaining, board.daysLeft, board.latestLabel, board.headline,
        ).joinToString(" ")
        assertFalse(blob.contains("week", ignoreCase = true))
        assertFalse(blob.contains("Survive", ignoreCase = true))
        assertFalse(blob.contains("wish", ignoreCase = true))
        assertFalse(blob.contains("99,999"))
        assertTrue(blob.contains("16 хоног"))
    }

    @Test
    fun expenseHeadlineIsTheNewRow() {
        val snapshot = snap()
        val board = NotifyCopy.expense(snapshot.spend.latestExpense!!, snapshot)
        assertTrue(board.headline!!.contains("lunch"))
        assertEquals("₮10,000", board.spent)
    }

    @Test
    fun noLimitHidesDelta() {
        val board = NotifyCopy.dashboard(snap(limit = 0.0).let {
            it.copy(spend = it.spend.copy(hasHardLimit = false, dailyLimit = 0.0))
        })
        assertNull(board.limit)
        assertNull(board.delta)
        assertFalse(board.hasLimit)
    }

    @Test
    fun bankReceiptsPreserveRecordedDifferencesAndSupportOlderSnapshots() {
        val receipt = """{"id":"fixture","direction":"expense","amount":20,"balance":70,"date":"2026-10-22",
            "occurredAt":"2026-10-22T04:00:00Z","recordedAt":"2026-10-22T04:00:00Z"}"""
        assertNull(LifeJson.decodeFromString(BankTransaction.serializer(), receipt).missingAmount)
        val updated = receipt.dropLast(1) + ""","missingAmount":10}"""
        assertEquals(10.0, LifeJson.decodeFromString(BankTransaction.serializer(), updated).missingAmount)
    }

    @Test
    fun heaterStatusSurvivesAnOlderSnapshotWithFastingData() {
        val now = Instant.parse("2026-10-22T04:00:00Z")
        val current = snap().copy(
            heater = HeaterSchedule(mode = "repeat", startsAt = now.toString()),
        )
        val cached = LifeJson.encodeToString(MobileSnapshot.serializer(), current)
            .dropLast(1) + ",\"fasting\":{\"active\":{\"id\":\"old-session\"}}}"
        val snapshot = LifeJson.decodeFromString(MobileSnapshot.serializer(), cached)
        assertEquals("Халаагуур асаалттай", NotifyCopy.dashboard(snapshot, now = now).heater)
        assertEquals("₮10,000", NotifyCopy.dashboard(snapshot, now = now).spent)
    }
}
