package life.android

import life.android.data.Copy
import life.android.data.Leftover
import life.android.data.Pace
import life.android.data.SpendSnapshot
import life.android.data.Survival
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PaceCopyTest {
    private fun snapshot() = SpendSnapshot(
        currency = "MNT",
        dailyLimit = 56165.0,
        hasHardLimit = true,
        pace = Pace(days = 23, total = 1896482.0, average = 1896482.0 / 23),
        leftover = Leftover(0.0, 2345802.0 / 27 * 20, 1896482.0, 20, 2345802.0 / 27),
        survival = Survival(status = "active", daysLeft = 8),
    )

    @Test
    fun recoveryUsesCyclePlanAndOneWindow() {
        val copy = Copy.paceBanner(snapshot())
        assertTrue(copy.title.contains("₮94,824/day"))
        assertTrue(copy.title.contains("2 days at ₮0"))
        assertTrue(copy.sub.contains("20 days"))
        assertTrue(copy.sub.contains("₮86,882/day plan"))
        assertFalse(copy.sub.contains("23 days"))
        assertFalse(copy.title.contains("14 days"))
    }

    @Test
    fun tomorrowReducesRecoveryByOneDay() {
        val snap = snapshot()
        val buffer = snap.leftover!!
        val tomorrow = snap.copy(
            dailyLimit = 449320.0 / 7,
            leftover = buffer.copy(daysElapsed = 21, expected = buffer.dailyPlan * 21),
            survival = snap.survival.copy(daysLeft = 7),
        )
        assertTrue(Copy.paceBanner(tomorrow).title.contains("1 day at ₮0"))
    }

    @Test
    fun recoveryBeyondWindowIsExplicit() {
        val snap = snapshot()
        assertTrue(Copy.paceBanner(snap.copy(survival = snap.survival.copy(daysLeft = 2))).sub.contains("extends beyond"))
    }
}
