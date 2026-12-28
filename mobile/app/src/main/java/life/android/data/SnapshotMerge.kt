package life.android.data

import java.time.Instant

object SnapshotMerge {
    fun mergeRealtime(previous: MobileSnapshot?, incoming: MobileSnapshot): MobileSnapshot {
        requireVersion(incoming)
        if (previous == null) return dedupe(incoming)
        // An event can be delayed until after a newer full refresh. Its old
        // budget and payday settings must not replace the server's latest copy.
        if (isNewer(previous, incoming)) return dedupe(previous)

        val byId = LinkedHashMap<String, Expense>()
        previous.spend.expenses.forEach { byId[it.id] = it }
        incoming.spend.expenses.forEach { byId[it.id] = it }
        incoming.addedExpenses.forEach { byId[it.id] = it }
        incoming.latestExpense?.let { byId[it.id] = it }
        incoming.spend.latestExpense?.let { byId[it.id] = it }

        val expenses = byId.values.deduped()
        val savings = mergeSavings(previous.savings, incoming.savings)
        return incoming.copy(
            spend = incoming.spend.copy(
                expenses = expenses,
                categories = (previous.spend.categories + incoming.spend.categories)
                    .associateBy { it.id }.values.toList(),
                transactions = previous.spend.transactions,
                bankSwitch = previous.spend.bankSwitch,
                balanceComparison = incoming.spend.balanceComparison
                    ?: previous.spend.balanceComparison?.takeIf { it.basis == "bank" },
                betting = previous.spend.betting,
                loans = previous.spend.loans,
                wishes = previous.spend.wishes,
                billAdvice = incoming.spend.billAdvice ?: previous.spend.billAdvice?.copy(leftover = null, rawLeftover = null, shortfall = null, safeToSpend = null, spendableAfterBills = null),
                latestExpense = incoming.latestExpense
                    ?: incoming.spend.latestExpense
                    ?: previous.spend.latestExpense,
            ),
            savings = savings,
            bills = incoming.bills ?: previous.bills,
            heater = incoming.heater ?: previous.heater,
            salaryLogs = incoming.salaryLogs ?: previous.salaryLogs,
            steamWishlist = incoming.steamWishlist ?: previous.steamWishlist,
            electricity = incoming.electricity ?: previous.electricity,
            latestExpense = incoming.latestExpense
                ?: incoming.spend.latestExpense
                ?: previous.latestExpense,
            actionLog = ActionLog.merge(previous.actionLog, incoming.actionLog),
        ).let(::dedupe)
    }

    fun mergeFullGet(previous: MobileSnapshot?, incoming: MobileSnapshot): MobileSnapshot {
        requireVersion(incoming)
        if (previous == null) return dedupe(incoming)
        val newerRealtime = isNewer(previous, incoming)
        // A stale GET must not wipe an expense that just arrived on the socket.
        // A newer GET is the server's list: keeping local-only rows resurrected
        // deleted expenses and copies whose save lost a race.
        val merged = if (newerRealtime) mergeRealtime(incoming, previous) else incoming
        return dedupe(
            merged.copy(
                bills = incoming.bills,
                heater = incoming.heater,
                salaryLogs = incoming.salaryLogs ?: previous.salaryLogs,
                steamWishlist = incoming.steamWishlist ?: previous.steamWishlist,
                electricity = incoming.electricity ?: previous.electricity,
                // Compact expense events can be newer, but only a full GET carries goal accounts.
                savings = merged.savings?.copy(goals = incoming.savings?.goals),
                // A full response owns bill edits/deletions; a later expense event may
                // own newer spending numbers, so do not claim coverage using older funds.
                spend = merged.spend.copy(transactions = incoming.spend.transactions,
                    balanceComparison = incoming.spend.balanceComparison,
                    categories = if (newerRealtime) merged.spend.categories else incoming.spend.categories,
                    billAdvice = if (newerRealtime)
                    incoming.spend.billAdvice?.copy(leftover = null, rawLeftover = null, shortfall = null, safeToSpend = null, spendableAfterBills = null)
                    else incoming.spend.billAdvice),
                actionLog = ActionLog.merge(previous.actionLog, incoming.actionLog),
            ),
        )
    }

    fun newExpenseIds(
        previousKnown: Set<String>,
        snapshot: MobileSnapshot,
        knownSmsKeys: Set<String> = emptySet(),
    ): List<String> {
        if (previousKnown.isEmpty()) return emptyList()
        return snapshot.spend.expenses.mapNotNull { expense ->
            val smsKey = expense.smsKey?.takeIf { it.isNotBlank() }
            if (expense.id in previousKnown) return@mapNotNull null
            if (smsKey != null && smsKey in knownSmsKeys) return@mapNotNull null
            expense.id
        }
    }

    /** Collapse duplicate ids and the same bank SMS stored under two ids. */
    fun dedupe(snapshot: MobileSnapshot): MobileSnapshot {
        val expenses = snapshot.spend.expenses.deduped()
        val ids = expenses.map { it.id }.toSet()
        val latest = listOfNotNull(snapshot.latestExpense, snapshot.spend.latestExpense)
            .firstOrNull { it.id in ids }
            ?: expenses.firstOrNull()
        return snapshot.copy(
            addedExpenses = snapshot.addedExpenses.deduped(),
            latestExpense = latest,
            spend = snapshot.spend.copy(expenses = expenses, latestExpense = latest),
        )
    }

    fun requireVersion(snapshot: MobileSnapshot) {
        if (snapshot.version != SNAPSHOT_VERSION) {
            throw BadSnapshotVersion(snapshot.version)
        }
        if (!snapshot.ok) {
            throw IllegalStateException("snapshot ok=false")
        }
    }

    private fun isNewer(left: MobileSnapshot, right: MobileSnapshot): Boolean {
        val leftTime = runCatching { Instant.parse(left.generatedAt) }.getOrNull()
        val rightTime = runCatching { Instant.parse(right.generatedAt) }.getOrNull()
        return leftTime != null && rightTime != null && leftTime > rightTime
    }
}

class BadSnapshotVersion(val version: Int) : IllegalStateException(
    "Unsupported snapshot version $version (expected $SNAPSHOT_VERSION)",
)

private fun Iterable<Expense>.sortedNewest(): List<Expense> =
    sortedWith(compareByDescending<Expense> { it.createdAt }.thenByDescending { it.id })

private fun Iterable<Expense>.deduped(): List<Expense> {
    val byId = LinkedHashMap<String, Expense>()
    for (expense in this) {
        val prior = byId[expense.id]
        if (prior == null || expense.createdAt >= prior.createdAt) byId[expense.id] = expense
    }
    val plain = ArrayList<Expense>()
    val bySms = LinkedHashMap<String, Expense>()
    for (expense in byId.values) {
        val sms = expense.smsKey?.takeIf { it.isNotBlank() }
        if (sms == null) {
            plain += expense
        } else {
            val prior = bySms[sms]
            if (prior == null || expense.createdAt >= prior.createdAt) bySms[sms] = expense
        }
    }
    return (plain + bySms.values).sortedNewest()
}

private fun mergeSavings(old: SavingsSnapshot?, incoming: SavingsSnapshot?): SavingsSnapshot? {
    if (incoming == null) return old
    if (old == null) return incoming
    val byId = LinkedHashMap<String, DepositLogEntry>()
    old.depositHistory.forEach { byId[it.id] = it }
    incoming.depositHistory.forEach { byId[it.id] = it }
    val history = byId.values.sortedByDescending { it.date + it.id }
    return incoming.copy(depositHistory = history, goals = incoming.goals ?: old.goals)
}
