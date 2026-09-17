package life.android.data

object SnapshotMerge {
    fun mergeRealtime(previous: MobileSnapshot?, incoming: MobileSnapshot): MobileSnapshot {
        requireVersion(incoming)
        if (previous == null) return incoming.copy(spend = incoming.spend.copy(expenses = incoming.spend.expenses.sortedNewest()))

        val byId = LinkedHashMap<String, Expense>()
        previous.spend.expenses.forEach { byId[it.id] = it }
        incoming.spend.expenses.forEach { byId[it.id] = it }
        incoming.addedExpenses.forEach { byId[it.id] = it }
        incoming.latestExpense?.let { byId[it.id] = it }
        incoming.spend.latestExpense?.let { byId[it.id] = it }

        val expenses = byId.values.sortedNewest()
        val savings = mergeSavings(previous.savings, incoming.savings)
        return incoming.copy(
            spend = incoming.spend.copy(
                expenses = expenses,
                latestExpense = incoming.latestExpense
                    ?: incoming.spend.latestExpense
                    ?: previous.spend.latestExpense,
            ),
            savings = savings,
            latestExpense = incoming.latestExpense
                ?: incoming.spend.latestExpense
                ?: previous.latestExpense,
            actionLog = ActionLog.merge(previous.actionLog, incoming.actionLog),
        )
    }

    fun mergeFullGet(previous: MobileSnapshot?, incoming: MobileSnapshot): MobileSnapshot {
        requireVersion(incoming)
        if (previous == null) return incoming
        val newerRealtime = previous.generatedAt > incoming.generatedAt
        val merged = if (newerRealtime) mergeRealtime(incoming, previous) else incoming
        val extras = previous.spend.expenses.filter { old ->
            merged.spend.expenses.none { it.id == old.id }
        }
        val withLogs = merged.copy(
            actionLog = ActionLog.merge(previous.actionLog, incoming.actionLog),
        )
        return if (extras.isEmpty()) withLogs
        else withLogs.copy(spend = withLogs.spend.copy(expenses = (withLogs.spend.expenses + extras).sortedNewest()))
    }

    fun newExpenseIds(previousKnown: Set<String>, snapshot: MobileSnapshot): List<String> {
        val incoming = snapshot.allExpenseIds()
        if (previousKnown.isEmpty()) return emptyList()
        return incoming.filter { it !in previousKnown }
    }

    fun requireVersion(snapshot: MobileSnapshot) {
        if (snapshot.version != SNAPSHOT_VERSION) {
            throw BadSnapshotVersion(snapshot.version)
        }
        if (!snapshot.ok) {
            throw IllegalStateException("snapshot ok=false")
        }
    }
}

class BadSnapshotVersion(val version: Int) : IllegalStateException(
    "Unsupported snapshot version $version (expected $SNAPSHOT_VERSION)",
)

private fun Iterable<Expense>.sortedNewest(): List<Expense> =
    sortedWith(compareByDescending<Expense> { it.createdAt }.thenByDescending { it.id })

private fun mergeSavings(old: SavingsSnapshot?, incoming: SavingsSnapshot?): SavingsSnapshot? {
    if (incoming == null) return old
    if (old == null) return incoming
    val byId = LinkedHashMap<String, DepositLogEntry>()
    old.depositHistory.forEach { byId[it.id] = it }
    incoming.depositHistory.forEach { byId[it.id] = it }
    val history = byId.values.sortedByDescending { it.date + it.id }
    return incoming.copy(depositHistory = history)
}
