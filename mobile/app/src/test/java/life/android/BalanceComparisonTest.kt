package life.android

import kotlinx.serialization.decodeFromString
import life.android.data.BalanceComparison
import life.android.data.BalanceComparisonCopy
import life.android.data.BalanceComparisonPoint
import life.android.data.LifeJson
import life.android.data.MobileSnapshot
import life.android.data.SnapshotMerge
import life.android.data.SpendSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BalanceComparisonTest {
    private val point = BalanceComparisonPoint(status = "available", date = "2026-09-26", balance = 1_725_000.0,
        gap = 200_000.0, zeroSpendDays = 3)
    private val comparison = BalanceComparison(today = "2026-10-26", currentBalance = 1_525_000.0,
        dailyPlan = 66_666.67, fullDaysLeft = 27, sameDateLastMonth = point)

    @Test
    fun copyShowsEstimatedHistoryAndAnInformationalZeroSpendEquivalent() {
        val fact = BalanceComparisonCopy.fact(comparison, point, "MNT", false)
        assertTrue(fact.contains("зарцуулалтын тооцоолол"))
        assertTrue(fact.contains("₮1,725,000"))
        assertTrue(fact.contains("2026.09.26"))
        assertTrue(fact.contains("₮1,525,000"))
        val potential = BalanceComparisonCopy.potential(comparison, point, "MNT")!!
        assertTrue(potential.contains("3 хоног"))
        assertTrue(potential.contains("₮66,666"))
        assertTrue(potential.contains("нэмэгдүүлэхгүй"))
        assertFalse(potential.contains("давсан"))
        assertTrue(BalanceComparisonCopy.potential(comparison, point.copy(exceedsCycle = true), "MNT")!!.contains("давсан"))
        assertNull(BalanceComparisonCopy.potential(comparison, point.copy(gap = -1.0), "MNT"))
    }

    @Test
    fun missingHistoryNeverShowsZeroOrAnInventedDay() {
        val point = BalanceComparisonPoint(status = "shorter_cycle", cycleDay = 30)
        assertTrue(BalanceComparisonCopy.fact(comparison, point, "MNT", true).contains("30 өдрөөс өмнө дууссан"))
        assertNull(BalanceComparisonCopy.potential(comparison, point, "MNT"))
    }

    @Test
    fun compactEventsClearStaleLookbackAndFullRefreshRestoresIt() {
        val previous = MobileSnapshot(true, 1, "2026-10-26T00:00:00Z", "MNT", SpendSnapshot(balanceComparison = comparison))
        val compact = previous.copy(generatedAt = "2026-10-26T00:01:00Z", spend = SpendSnapshot())
        val updated = SnapshotMerge.mergeRealtime(previous, compact)
        assertNull(updated.spend.balanceComparison)
        val refreshed = previous.copy(generatedAt = "2026-10-26T00:02:00Z")
        assertEquals(comparison, SnapshotMerge.mergeFullGet(updated, refreshed).spend.balanceComparison)
    }

    @Test
    fun oldCachedSnapshotsAndOptionalComparisonFieldsRemainCompatible() {
        val old = LifeJson.decodeFromString<SpendSnapshot>("""{"todayTotal":100} """)
        assertNull(old.balanceComparison)
        val next = LifeJson.decodeFromString<SpendSnapshot>("""{"balanceComparison":{"today":"2026-10-26","sameDateLastMonth":{"status":"available","balance":1725000}}} """)
        assertEquals(1_725_000.0, next.balanceComparison!!.sameDateLastMonth.balance!!, 0.0)
    }

    @Test
    fun recordedBankHistoryShowsTheHistoricalAmountWithoutRepeatingTheLatestBalance() {
        val saved = point.copy(source = "bank", observedOn = "2026-09-25", balance = 1_725_000.57)
        val bank = comparison.copy(basis = "bank", currentObservedOn = "2026-10-26")
        val fact = BalanceComparisonCopy.fact(bank, saved, "MNT", false)
        assertTrue(fact.contains("мэдээлсэн банкны үлдэгдэл"))
        assertFalse(fact.contains("тооцоолсон"))
        assertTrue(fact.contains("1,725,000.57"))
        assertFalse(fact.contains("1,525,000"))
        assertTrue(BalanceComparisonCopy.note(bank).contains("SMS-ийн хязгаар"))
    }

    @Test
    fun sourceCorrectionRefreshesTheExistingExpenseWithoutAnotherAlert() {
        val row = """{"id":"power","amount":12000,"category":"bills","date":"2026-11-07","createdAt":"2026-11-07T01:00:00Z"}"""
        val original = LifeJson.decodeFromString<SpendSnapshot>("""{"transactions":[$row],"expenses":[$row]}""")
        assertFalse(original.transactions.single().differentSource)
        val updated = row.dropLast(1) + ""","differentSource":true}"""
        val corrected = LifeJson.decodeFromString<SpendSnapshot>("""{"transactions":[$updated],"expenses":[$updated],"todayTotal":0}""")
        val before = MobileSnapshot(true, 1, "2026-11-07T01:00:00Z", "MNT", original)
        val after = SnapshotMerge.mergeFullGet(before, before.copy(generatedAt = "2026-11-07T02:00:00Z", spend = corrected))
        assertTrue(after.spend.transactions.single().differentSource)
        assertTrue(after.spend.expenses.single().differentSource)
        assertTrue(SnapshotMerge.newExpenseIds(setOf("power"), after).isEmpty())
    }

    @Test
    fun fullSnapshotDecodesIncomeAndCompactExpenseEventsRetainTransactionHistory() {
        val spend = LifeJson.decodeFromString<SpendSnapshot>("""{"transactions":[{"id":"sms:income","amount":5000.50,"category":"other","note":"CASH BACK","date":"2026-10-26","createdAt":"2026-10-26T04:00:00Z","bankOnly":true,"bank":{"id":"sms:income","direction":"income","amount":5000.50,"balance":105000.57,"date":"2026-10-26","occurredAt":"2026-10-26T04:00:00Z","recordedAt":"2026-10-26T04:00:00Z"}}]}""")
        assertEquals("income", spend.transactions.first().bank!!.direction)
        assertEquals(105000.57, spend.transactions.first().bank!!.balance, 0.0)
        val previous = MobileSnapshot(true, 1, "2026-10-26T00:00:00Z", "MNT", spend)
        val compact = previous.copy(generatedAt = "2026-10-26T00:01:00Z", spend = SpendSnapshot())
        assertEquals(spend.transactions, SnapshotMerge.mergeRealtime(previous, compact).spend.transactions)
        val empty = compact.copy(generatedAt = "2026-10-26T00:02:00Z")
        assertTrue(SnapshotMerge.mergeFullGet(previous, empty).spend.transactions.isEmpty())
    }
}
