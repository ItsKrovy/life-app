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
        assertTrue(fact.contains("estimated spending balance"))
        assertTrue(fact.contains("₮1,725,000"))
        assertTrue(fact.contains("September 26, 2026"))
        assertTrue(fact.contains("higher than today’s ₮1,525,000"))
        val potential = BalanceComparisonCopy.potential(comparison, point, "MNT")!!
        assertTrue(potential.contains("3 days of zero spending"))
        assertTrue(potential.contains("don’t increase your current balance"))
        assertFalse(potential.contains("exceeds"))
        assertTrue(BalanceComparisonCopy.potential(comparison, point.copy(exceedsCycle = true), "MNT")!!.contains("exceeds"))
        assertNull(BalanceComparisonCopy.potential(comparison, point.copy(gap = -1.0), "MNT"))
    }

    @Test
    fun missingHistoryNeverShowsZeroOrAnInventedDay() {
        val point = BalanceComparisonPoint(status = "shorter_cycle", cycleDay = 30)
        assertTrue(BalanceComparisonCopy.fact(comparison, point, "MNT", true).contains("ended before day 30"))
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
    fun recordedBankHistoryShowsReportedBalancesAndObservationDate() {
        val saved = point.copy(source = "bank", observedOn = "2026-09-25", balance = 1_725_000.57)
        val bank = comparison.copy(basis = "bank", currentObservedOn = "2026-10-26")
        val fact = BalanceComparisonCopy.fact(bank, saved, "MNT", false)
        assertTrue(fact.contains("last reported bank balance"))
        assertFalse(fact.contains("estimated"))
        assertTrue(fact.contains("1,725,000.57"))
        assertTrue(BalanceComparisonCopy.note(bank).contains("October 26, 2026"))
        assertTrue(BalanceComparisonCopy.note(bank).contains("SMS threshold"))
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
