package life.android

import life.android.data.Copy
import life.android.data.CycleUsage
import life.android.data.Leftover
import life.android.data.Pace
import life.android.data.SpendSnapshot
import life.android.data.Survival
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PaceCopyTest {
    private fun snapshot() = SpendSnapshot(
        currency = "MNT",
        dailyLimit = 56165.0,
        hasHardLimit = true,
        pace = Pace(
            days = 23,
            total = 1896482.0,
            average = 1896482.0 / 23
        ),
        leftover = Leftover(
            0.0,
            2345802.0 / 27 * 20,
            1896482.0,
            20,
            2345802.0 / 27
        ),
        survival = Survival(
            status = "active",
            daysLeft = 8
        ),
    )

    @Test
    fun overviewLabelsOnlyTheActiveAllowanceAsTodaysLimit() {
        val spend = snapshot()
        assertEquals("Өнөөдрийн хязгаар", Copy.surviveLabel(spend))
        assertEquals("Өдрийн дундаж", Copy.surviveLabel(spend.copy(survival = Survival(status = "daily_only"))))
    }

    @Test
    fun recoveryUsesCyclePlanAndOneWindow() {
        val copy = Copy.paceBanner(snapshot())

        assertTrue(copy.title.contains("Өдрийн дундаж: ₮94,824"))
        assertTrue(copy.title.contains("2 хоног зарлага гаргахгүй"))
        assertTrue(copy.sub.contains("20 хоног"))
        assertTrue(copy.sub.contains("Өдрийн төсөв: ₮86,881"))
        assertTrue(copy.sub.contains("₮1,896,482"))
        assertTrue(copy.sub.contains("₮158,851"))

        assertFalse(copy.sub.contains("23 хоног"))
        assertFalse(copy.title.contains("14 хоног"))
    }

    @Test
    fun transfersUseCycleCashWithoutAddingRecoveryDays() {
        val spend = snapshot().copy(
            dailyLimit = 66_666.0,
            recoveryDays = 0,
            survival = Survival(
                status = "active", daysLeft = 28, remaining = 1_900_000.0,
                dailySurvival = 1_900_000.0 / 28, baselineDaily = 2_000_000.0 / 30,
                usage = CycleUsage(100_000.0, 500_000.0, 500_000.0, 0.0, 1_100_000.0, 3_000_000.0, 37),
            ),
            leftover = Leftover(100_000.0, 200_000.0, 100_000.0, 3, 2_000_000.0 / 30),
        )
        assertEquals("₮66,666", Copy.surviveValue(spend))
        assertTrue(Copy.surviveHint(spend)!!.contains("₮67,857"))
        val copy = Copy.paceBanner(spend)
        assertEquals(copy, Copy.paceBanner(spend.copy(recoveryDays = null)))
        assertTrue(copy.sub.contains("₮66,666"))
        assertFalse(copy.title.contains("зарлага гаргахгүй"))
        assertTrue(Copy.usageDetails(spend.survival.usage!!, "MNT").contains("₮500,000"))
    }

    @Test
    fun tomorrowReducesRecoveryByOneDay() {
        val snap = snapshot()
        val buffer = snap.leftover!!

        val tomorrow = snap.copy(
            dailyLimit = 449320.0 / 7,
            leftover = buffer.copy(
                daysElapsed = 21,
                expected = buffer.dailyPlan * 21
            ),
            survival = snap.survival.copy(daysLeft = 7),
        )

        assertTrue(
            Copy.paceBanner(tomorrow).title.contains(
                "1 хоног зарлага гаргахгүй"
            )
        )
    }

    @Test
    fun recoveryBeyondWindowIsExplicit() {
        val snap = snapshot()

        val copy = Copy.paceBanner(
            snap.copy(
                survival = snap.survival.copy(daysLeft = 2)
            )
        )

        assertTrue(
            copy.sub.contains(
                "Зөрүүг нөхөхөд төсвийн үлдсэн хугацаа хүрэлцэхгүй"
            )
        )
    }

    @Test
    fun cashShortfallExtendsRecoveryPastTheSpendingAverage() {
        val snap = snapshot().copy(
            dailyLimit = 64000.0 / 11,
            leftover = Leftover(
                0.0,
                1482943.0,
                1788865.0,
                22,
                67406.5,
                cashDeficit = 610065.0
            ),
            survival = Survival(
                status = "active",
                daysLeft = 11,
                remaining = 64000.0
            ),
        )

        val copy = Copy.paceBanner(snap)

        assertTrue(copy.title.contains("10 хоног зарлага гаргахгүй"))
        assertTrue(copy.sub.contains("₮610,065 дутуу"))
        assertTrue(
            copy.sub.contains(
                "Зарлага гаргахгүй байлаа ч дансны үлдэгдэл нэмэгдэхгүй"
            )
        )

        assertFalse(copy.title.contains("5 хоног"))

        val buffer = snap.leftover!!

        val tomorrow = snap.copy(
            leftover = buffer.copy(
                daysElapsed = 23,
                expected = buffer.dailyPlan * 23,
                cashDeficit = buffer.cashDeficit - buffer.dailyPlan
            )
        )

        assertTrue(
            Copy.paceBanner(tomorrow).title.contains(
                "9 хоног зарлага гаргахгүй"
            )
        )
    }

    @Test
    fun cashShortfallCannotBeCoveredByAQuietAverage() {
        val snap = snapshot().copy(
            dailyLimit = 64000.0 / 11,
            todayTotal = 7000.0,
            todayCovered = true,
            leftover = Leftover(
                0.0,
                1482943.0,
                100000.0,
                22,
                67406.5,
                cashDeficit = 610065.0
            ),
            survival = Survival(
                status = "active",
                daysLeft = 11,
                remaining = 64000.0
            ),
        )

        val copy = Copy.paceBanner(snap)

        assertTrue(copy.title.contains("10 хоног зарлага гаргахгүй"))
        assertTrue(copy.sub.contains("₮610,065 дутуу"))

        assertFalse(
            copy.title.contains(
                "Хэтэрсэн зардлыг хуримтлагдсан дүн дааж байна"
            )
        )
    }
}
