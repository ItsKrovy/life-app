package life.android

import life.android.data.BadSnapshotVersion
import life.android.data.Expense
import life.android.data.MobileSnapshot
import life.android.data.RealtimeConfig
import life.android.data.SpendSnapshot
import life.android.data.SnapshotMerge
import life.android.data.allExpenseIds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapshotMergeTest {
    private fun expense(id: String, amount: Double = 1000.0, created: String = "2026-08-16T03:00:00.000Z") = Expense(
        id = id,
        amount = amount,
        category = "food",
        note = id,
        date = "2026-08-16",
        createdAt = created,
    )

    private fun snap(
        generatedAt: String,
        expenses: List<Expense>,
        added: List<Expense> = emptyList(),
        today: Double = 0.0,
    ) = MobileSnapshot(
        ok = true,
        version = 1,
        generatedAt = generatedAt,
        currency = "MNT",
        spend = SpendSnapshot(
            todayTotal = today,
            expenses = expenses,
            latestExpense = expenses.firstOrNull(),
        ),
        addedExpenses = added,
        latestExpense = added.firstOrNull() ?: expenses.firstOrNull(),
        realtime = RealtimeConfig(enabled = true, key = "pub", cluster = "ap4"),
    )

    @Test
    fun pusherDoesNotDuplicateById() {
        val first = snap("2026-08-16T12:00:00Z", listOf(expense("a"), expense("b")), today = 2000.0)
        val pusher = snap(
            "2026-08-16T12:00:01Z",
            listOf(expense("c", 400_000.0, "2026-08-16T12:00:01Z"), expense("a")),
            added = listOf(expense("c", 400_000.0, "2026-08-16T12:00:01Z")),
            today = 402_000.0,
        )
        val merged = SnapshotMerge.mergeRealtime(first, pusher)
        val ids = merged.spend.expenses.map { it.id }
        assertEquals(setOf("a", "b", "c"), ids.toSet())
        assertEquals(3, ids.size)
        assertEquals("c", ids.first())
        assertEquals(402_000.0, merged.spend.todayTotal, 0.0)
    }

    @Test
    fun newIdsSkipFirstIngest() {
        val incoming = snap("t", listOf(expense("a"), expense("b")))
        assertTrue(SnapshotMerge.newExpenseIds(emptySet(), incoming).isEmpty())
        val second = snap("t2", listOf(expense("c"), expense("a"), expense("b")), added = listOf(expense("c")))
        assertEquals(listOf("c"), SnapshotMerge.newExpenseIds(incoming.allExpenseIds(), second))
    }

    @Test
    fun getKeepsLocalOnlyRowsIfServerTrimmed() {
        val local = snap("2026-08-16T12:00:02Z", listOf(expense("new"), expense("old")))
        val get = snap("2026-08-16T12:00:00Z", listOf(expense("old")))
        val merged = SnapshotMerge.mergeFullGet(local, get)
        assertTrue(merged.spend.expenses.any { it.id == "new" })
    }

    @Test(expected = BadSnapshotVersion::class)
    fun rejectsOtherVersions() {
        val bad = snap("t", emptyList()).copy(version = 2)
        SnapshotMerge.requireVersion(bad)
    }
}
