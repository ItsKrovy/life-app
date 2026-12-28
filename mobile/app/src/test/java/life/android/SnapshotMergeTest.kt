package life.android

import life.android.data.ActionLog
import life.android.data.ActionLogEntry
import life.android.data.ActionLogSnapshot
import life.android.data.BadSnapshotVersion
import life.android.data.BalanceComparison
import life.android.data.Expense
import life.android.data.GoalSavingsAccount
import life.android.data.GoalSavingsPlan
import life.android.data.GoalSavingsSnapshot
import life.android.data.CategoryInfo
import life.android.data.Loan
import life.android.data.LoanPayment
import life.android.data.LoansSnapshot
import life.android.data.MobileSnapshot
import life.android.data.RealtimeConfig
import life.android.data.SavingsSnapshot
import life.android.data.SpendSnapshot
import life.android.data.SnapshotMerge
import life.android.data.Survival
import life.android.data.allExpenseIds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapshotMergeTest {
    @Test
    fun compactEventsKeepTheHandoverUntilAnAuthenticatedRefresh() {
        val start = snap("2026-12-15T01:00:00Z", emptyList())
        val state = life.android.data.BankSwitchStatus("pending", "132525")
        val pending = start.copy(spend = start.spend.copy(bankSwitch = state))
        val event = snap("2026-12-15T01:01:00Z", listOf(expense("new")))
        val merged = SnapshotMerge.mergeRealtime(pending, event)
        assertEquals(state, merged.spend.bankSwitch)
        val completed = state.copy(status = "completed")
        val full = snap("2026-12-15T01:02:00Z", emptyList())
        assertEquals(completed, SnapshotMerge.mergeFullGet(merged,
            full.copy(spend = full.spend.copy(bankSwitch = completed))).spend.bankSwitch)
    }

    @Test
    fun compactEventsPreserveLoansAndFullRefreshOwnsRepaymentHistory() {
        val loan = Loan("fixture-loan", 100.5, "2026-12-17", createdAt = "2026-12-15T00:00:00Z")
        val loans = LoansSnapshot(all = listOf(loan), pending = listOf(loan))
        val start = snap("2026-12-15T01:00:00Z", emptyList())
        val previous = start.copy(spend = start.spend.copy(loans = loans))
        val event = snap("2026-12-15T01:02:00Z", listOf(expense("new")))
        val paid = loan.copy(paidAt = "2026-12-15T01:01:00Z",
            payments = listOf(LoanPayment("fixture-payment", 100.5, "2026-12-15", expenseId = "debit")))
        val full = snap("2026-12-15T01:01:00Z", emptyList())
        val merged = SnapshotMerge.mergeRealtime(previous, event)
        assertEquals(loans, merged.spend.loans)
        val freshLoans = LoansSnapshot(all = listOf(paid))
        val refreshed = SnapshotMerge.mergeFullGet(merged, full.copy(spend = full.spend.copy(loans = freshLoans)))
        assertEquals(freshLoans, refreshed.spend.loans)
        assertEquals("new", refreshed.spend.expenses.single().id)
    }

    @Test
    fun compactEventsPreserveSavedGoalsAndAnOverlappingFullGetCanClearTheOldPlan() {
        val account = GoalSavingsAccount("gpu", "GPU", 100_000.0, 900_000.0)
        val goals = GoalSavingsSnapshot(
            accounts = listOf(account),
            currentPlan = GoalSavingsPlan("november", "2026-11-01", "2026-11-30"),
        )
        val previous = snap("2026-11-30T16:00:00Z", emptyList()).copy(
            savings = SavingsSnapshot(goals = goals),
        )
        val newGoals = goals.copy(accounts = listOf(account.copy(balance = 200_000.0)), currentPlan = null)
        val full = snap("2026-11-30T16:01:00Z", emptyList()).copy(
            savings = SavingsSnapshot(goals = newGoals),
        )
        val event = snap("2026-11-30T16:01:01Z", listOf(expense("new"))).copy(
            savings = SavingsSnapshot(),
        )
        val live = SnapshotMerge.mergeRealtime(previous, event)
        assertEquals(goals, live.savings?.goals)
        val merged = SnapshotMerge.mergeFullGet(live, full)
        assertEquals(newGoals, merged.savings?.goals)
        assertEquals("new", merged.spend.expenses.single().id)
    }

    @Test
    fun compactExpenseEventsMergeCategoryLabelsAndFullRefreshOwnsDeletions() {
        val food = CategoryInfo("food", "Eating out", "🍜", "#123456")
        val market = CategoryInfo("groceries", "Groceries", "🥬", "#22c55e")
        val bankBalance = BalanceComparison(basis = "bank", currentBalance = 66_643.35)
        val first = snap("2026-11-07T04:00:00Z", listOf(expense("a"))).let {
            it.copy(spend = it.spend.copy(categories = listOf(food), balanceComparison = bankBalance))
        }
        val event = snap("2026-11-07T04:01:00Z", listOf(expense("b").copy(category = "groceries"))).let {
            it.copy(spend = it.spend.copy(categories = listOf(market)))
        }
        val merged = SnapshotMerge.mergeRealtime(first, event)
        assertEquals(listOf(food, market), merged.spend.categories)
        assertEquals(bankBalance, merged.spend.balanceComparison)
        val legacyEvent = event.copy(generatedAt = "2026-11-07T04:02:00Z", spend = event.spend.copy(categories = emptyList()))
        assertEquals(merged.spend.categories, SnapshotMerge.mergeRealtime(merged, legacyEvent).spend.categories)
        val updatedBalance = bankBalance.copy(currentBalance = 25_843.35)
        val refreshed = first.copy(generatedAt = "2026-11-07T04:03:00Z",
            spend = first.spend.copy(balanceComparison = updatedBalance))
        assertEquals(listOf(food), SnapshotMerge.mergeFullGet(merged, refreshed).spend.categories)
        assertEquals(updatedBalance, SnapshotMerge.mergeFullGet(merged, refreshed).spend.balanceComparison)
        assertEquals(merged.spend.categories, SnapshotMerge.mergeFullGet(merged, first).spend.categories)
    }

    @Test
    fun fullSnapshotUpdatesRefundWithoutTreatingItAsANewExpense() {
        val original = expense("game")
        val refunded = original.copy(refundedAt = "2026-08-16T12:01:00Z", refundedTax = 150.0,
            refundAmount = 750.0, refundReceivedOn = "2026-08-16", refundUpdatedAt = "2026-08-16T12:01:00Z")
        val previous = snap("2026-08-16T12:00:00Z", listOf(original), today = 1000.0)
        val incoming = snap("2026-08-16T12:01:01Z", listOf(refunded), today = 0.0).let {
            it.copy(spend = it.spend.copy(survival = Survival(remaining = 9750.0)))
        }
        val merged = SnapshotMerge.mergeFullGet(previous, incoming)
        assertEquals(refunded, merged.spend.expenses.single())
        assertEquals(0.0, merged.spend.todayTotal, 0.0)
        assertEquals(750.0, merged.spend.expenses.single().refundAmount!!, 0.0)
        assertEquals(9750.0, merged.spend.survival.remaining, 0.0)
        assertTrue(SnapshotMerge.newExpenseIds(previous.allExpenseIds(), merged).isEmpty())
    }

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

    @Test
    fun newerGetDropsCopiesTheServerDoesNotHave() {
        val local = snap(
            "2026-08-16T12:00:02Z",
            listOf(expense("ghost", created = "2026-08-16T03:00:00.000Z"), expense("kept")),
        )
        val get = snap("2026-08-16T12:00:05Z", listOf(expense("kept")))
        val merged = SnapshotMerge.mergeFullGet(local, get)
        assertEquals(listOf("kept"), merged.spend.expenses.map { it.id })
    }

    @Test
    fun paydaySettingsRefreshReplacesDailyAmountsWithoutNewExpenses() {
        val cached = snap("2026-10-05T12:00:00.000Z", listOf(expense("a")))
        val refreshed = cached.copy(
            generatedAt = "2026-10-05T12:00:05.000Z",
            spend = cached.spend.copy(
                dailyLimit = 50_000.0,
                survival = Survival(dailySurvival = 50_000.0),
            ),
        )
        val merged = SnapshotMerge.mergeFullGet(cached, refreshed)
        assertEquals(50_000.0, merged.spend.dailyLimit, 0.0)
        assertEquals(50_000.0, merged.spend.survival.dailySurvival, 0.0)
    }

    @Test
    fun delayedExpenseEventCannotUndoRefreshedPaydaySettings() {
        val refreshed = snap("2026-10-05T12:00:05.000Z", listOf(expense("a"))).let {
            it.copy(spend = it.spend.copy(
                dailyLimit = 50_000.0,
                survival = Survival(dailySurvival = 50_000.0),
            ))
        }
        val delayed = refreshed.copy(
            generatedAt = "2026-10-05T12:00:00.000Z",
            spend = refreshed.spend.copy(
                dailyLimit = 30_000.0,
                survival = Survival(dailySurvival = 30_000.0),
            ),
        )
        val merged = SnapshotMerge.mergeRealtime(refreshed, delayed)
        assertEquals(50_000.0, merged.spend.dailyLimit, 0.0)
        assertEquals(50_000.0, merged.spend.survival.dailySurvival, 0.0)
    }

    @Test
    fun timestampsWithDifferentPrecisionCompareAsInstants() {
        val cached = snap("2026-10-05T12:00:00Z", listOf(expense("a")))
        val refreshed = cached.copy(
            generatedAt = "2026-10-05T12:00:00.100Z",
            spend = cached.spend.copy(dailyLimit = 50_000.0),
        )
        val merged = SnapshotMerge.mergeFullGet(cached, refreshed)
        assertEquals(50_000.0, merged.spend.dailyLimit, 0.0)
    }

    @Test
    fun sameSmsKeyCollapsesToOneRow() {
        val older = expense("a", created = "2026-08-16T03:00:00.000Z").copy(smsKey = "sms:1")
        val newer = expense("b", amount = 2500.0, created = "2026-08-16T03:00:01.000Z").copy(smsKey = "sms:1")
        val merged = SnapshotMerge.mergeRealtime(
            snap("2026-08-16T12:00:00Z", listOf(older)),
            snap("2026-08-16T12:00:01Z", listOf(newer), added = listOf(newer)),
        )
        assertEquals(listOf("b"), merged.spend.expenses.map { it.id })
    }

    @Test
    fun repeatOfTheSameSmsDoesNotCountAsNew() {
        val row = expense("b").copy(smsKey = "sms:1")
        val incoming = snap("t2", listOf(row))
        assertTrue(SnapshotMerge.newExpenseIds(setOf("a"), incoming, setOf("sms:1")).isEmpty())
    }

    @Test
    fun pusherEmptyLogDoesNotWipe() {
        val logged = snap("t1", listOf(expense("a"))).copy(
            actionLog = ActionLogSnapshot(
                updatedAt = "2026-08-16T12:00:00Z",
                currentCycleId = "rev-1",
                entries = listOf(
                    ActionLogEntry(
                        id = "expense-added:a",
                        at = "2026-08-16T12:00:00Z",
                        type = "expense_added",
                        title = "Expense added",
                    ),
                ),
            ),
        )
        val pusher = snap("t2", listOf(expense("b")))
        val merged = SnapshotMerge.mergeRealtime(logged, pusher)
        assertEquals(1, merged.actionLog.entries.size)
        assertEquals("expense-added:a", merged.actionLog.entries[0].id)
    }

    @Test
    fun logUnionNeverDrops() {
        val local = ActionLogSnapshot(
            updatedAt = "t1",
            entries = listOf(
                ActionLogEntry("a", "t1", "expense_added", title = "A"),
            ),
        )
        val remote = ActionLogSnapshot(
            updatedAt = "t2",
            entries = listOf(
                ActionLogEntry("b", "t2", "cycle_started", title = "B"),
            ),
        )
        val merged = ActionLog.merge(local, remote)
        assertEquals(setOf("a", "b"), merged.entries.map { it.id }.toSet())
        val both = ActionLog.merge(
            ActionLogSnapshot(updatedAt = "t2", entries = local.entries + remote.entries),
            ActionLogSnapshot(updatedAt = "t3", entries = emptyList()),
        )
        assertEquals(2, both.entries.size)
    }

    @Test
    fun groupsLiveCycleFirst() {
        val entries = listOf(
            ActionLogEntry("s1", "2026-08-01T00:00:00Z", "cycle_started", cycleId = "old", title = "Cycle started", detail = "Aug 1 – Aug 22"),
            ActionLogEntry("e1", "2026-08-10T00:00:00Z", "expense_added", cycleId = "old", title = "Expense added"),
            ActionLogEntry("end", "2026-08-19T00:00:00Z", "cycle_ended", cycleId = "old", title = "Cycle ended", detail = "Aug 1 – Aug 22"),
            ActionLogEntry("s2", "2026-08-19T00:00:01Z", "cycle_started", cycleId = "new", title = "Cycle started"),
        )
        val groups = ActionLog.group(entries, "new")
        assertEquals("new", groups[0].id)
        assertTrue(groups[0].live)
        assertEquals("old", groups[1].id)
        assertEquals(3, groups[1].entries.size)
    }

    @Test(expected = BadSnapshotVersion::class)
    fun rejectsOtherVersions() {
        val bad = snap("t", emptyList()).copy(version = 2)
        SnapshotMerge.requireVersion(bad)
    }
}
