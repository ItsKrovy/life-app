package life.android.data

object ActionLog {
    fun merge(previous: ActionLogSnapshot, incoming: ActionLogSnapshot): ActionLogSnapshot {
        val incomingEmpty = incoming.entries.isEmpty() && incoming.updatedAt.isBlank()
        if (incomingEmpty) return previous
        val byId = LinkedHashMap<String, ActionLogEntry>()
        previous.entries.forEach { byId[it.id] = it }
        incoming.entries.forEach { byId[it.id] = it }
        val entries = byId.values.sortedWith(
            compareByDescending<ActionLogEntry> { it.at }.thenByDescending { it.id },
        )
        val updatedAt =
            if (incoming.updatedAt >= previous.updatedAt) incoming.updatedAt else previous.updatedAt
        return ActionLogSnapshot(
            updatedAt = updatedAt,
            currentCycleId = incoming.currentCycleId ?: previous.currentCycleId,
            entries = entries,
        )
    }

    fun groups(snapshot: MobileSnapshot): List<ActionLogGroup> {
        val grouped = group(snapshot.actionLog.entries, snapshot.actionLog.currentCycleId)
        return grouped.map { group ->
            if (group.live) group.copy(amounts = liveAmounts(snapshot.spend)) else group
        }
    }

    fun group(
        entries: List<ActionLogEntry>,
        currentCycleId: String?,
    ): List<ActionLogGroup> {
        val byCycle = LinkedHashMap<String, MutableList<ActionLogEntry>>()
        val ungrouped = mutableListOf<ActionLogEntry>()
        entries.sortedWith(
            compareByDescending<ActionLogEntry> { it.at }.thenByDescending { it.id },
        ).forEach { row ->
            val cycleId = row.cycleId
            if (cycleId.isNullOrBlank()) ungrouped += row
            else byCycle.getOrPut(cycleId) { mutableListOf() }.add(row)
        }

        val groups = byCycle.map { (id, rows) ->
            val started = rows.find { it.type == "cycle_started" }
            val ended = rows.find { it.type == "cycle_ended" }
            val live = id == currentCycleId && ended == null
            ActionLogGroup(
                id = id,
                kind = "cycle",
                live = live,
                label = when {
                    live -> "Энэ тойрог"
                    !ended?.detail.isNullOrBlank() -> ended!!.detail!!
                    !started?.detail.isNullOrBlank() -> started!!.detail!!
                    else -> "Мөчлөг"
                },
                amounts = runningAmounts(rows),
                entries = rows,
            )
        }.sortedWith(
            compareByDescending<ActionLogGroup> { it.live }
                .thenByDescending { it.entries.firstOrNull()?.at.orEmpty() },
        )

        if (ungrouped.isEmpty()) return groups
        return groups + ActionLogGroup(
            id = "ungrouped",
            kind = "other",
            live = false,
            label = "Бусад",
            amounts = ActionLogAmounts(),
            entries = ungrouped,
        )
    }

    fun sourceLabel(source: String): String = when (source) {
        "sms" -> "SMS"
        "cron" -> "Крон"
        "api" -> "API"
        "system" -> "Систем"
        else -> "Апп"
    }

    fun typeEmoji(type: String): String = when (type) {
        "expense_added", "bank_debit_recorded" -> "➕"
        "income_added" -> "↙"
        "expense_updated" -> "✏️"
        "expense_refunded", "expense_refund_undone", "income_recovered", "income_recovery_undone" -> "↺"
        "expense_deleted", "savings_deleted", "self_tax_deleted", "loan_deleted", "wish_deleted" -> "🗑️"
        "savings_added" -> "🏦"
        "self_tax_paid", "self_tax_cleared" -> "⚡"
        "cycle_started" -> "▶"
        "cycle_ended" -> "⚑"
        "cycle_window_reset" -> "↺"
        "balance_retargeted" -> "💳"
        "cron_ran", "cron_skipped", "cron_failed" -> "⏰"
        "api_sms", "api_sms_skipped", "api_sms_duplicate", "api_sms_failed" -> "📲"
        "balance_refresh" -> "🔄"
        "loan_added", "loan_paid" -> "🏦"
        "wish_added", "wish_bought" -> "🎁"
        "tracking_toggled" -> "⏸"
        "data_cleared" -> "⚠️"
        else -> "•"
    }

    fun amountLine(amounts: ActionLogAmounts?, currency: String): String {
        if (amounts == null) return ""
        val parts = mutableListOf<String>()
        fun push(label: String, value: Double?) {
            if (value == null || value == 0.0) return
            val money = Money.format(value, currency)
            parts += if (label.isEmpty()) money else "$money $label"
        }
        push("in", amounts.balance)
        push("spent", amounts.spent)
        push("saved", amounts.saved)
        push("self-tax", amounts.selfTax)
        if (parts.isEmpty()) push("", amounts.amount)
        push("spendable", amounts.spendable)
        push("/day", amounts.dailyLimit)
        push("keep", amounts.keep)
        push("left", amounts.remaining)
        push("accrued", amounts.accrued)
        return parts.joinToString(" · ")
    }

    private fun runningAmounts(entries: List<ActionLogEntry>): ActionLogAmounts {
        val started = entries.find { it.type == "cycle_started" }
        val ended = entries.find { it.type == "cycle_ended" }
        if (ended?.amounts != null) {
            return ActionLogAmounts(
                balance = ended.amounts.balance ?: started?.amounts?.balance,
                spent = ended.amounts.spent,
                saved = ended.amounts.saved,
                selfTax = ended.amounts.selfTax,
                spendable = started?.amounts?.spendable,
                dailyLimit = started?.amounts?.dailyLimit,
                keep = started?.amounts?.keep,
            )
        }
        var spent = 0.0
        var saved = 0.0
        var selfTax = 0.0
        entries.forEach { row ->
            val amount = row.amounts?.amount ?: 0.0
            when (row.type) {
                "expense_added" -> spent += row.amounts?.spent ?: amount
                "expense_deleted" -> spent -= row.amounts?.spent ?: amount
                "expense_updated", "expense_refunded", "expense_refund_undone", "income_recovered", "income_recovery_undone" -> spent += row.amounts?.spent ?: 0.0
                "savings_added" -> saved += amount
                "savings_deleted" -> saved -= amount
                "self_tax_paid" -> selfTax += amount
                "self_tax_deleted" -> selfTax -= amount
            }
        }
        return ActionLogAmounts(
            balance = started?.amounts?.balance,
            spent = spent.coerceAtLeast(0.0),
            saved = saved.coerceAtLeast(0.0),
            selfTax = selfTax.coerceAtLeast(0.0),
            spendable = started?.amounts?.spendable,
            dailyLimit = started?.amounts?.dailyLimit,
            keep = started?.amounts?.keep,
        )
    }

    private fun liveAmounts(spend: SpendSnapshot): ActionLogAmounts {
        val saved = spend.expenses
            .filter { it.kind == "savings" || it.category == "savings" }
            .sumOf { it.amount }
        val selfTax = spend.expenses
            .filter { it.kind == "self_tax" || it.category == "self_tax" }
            .sumOf { it.amount }
        return ActionLogAmounts(
            balance = spend.survival.revenue.takeIf { it > 0 },
            spent = spend.survival.spentThisCycle.takeIf { it > 0 },
            saved = saved.takeIf { it > 0 },
            selfTax = selfTax.takeIf { it > 0 },
            dailyLimit = spend.dailyLimit.takeIf { it > 0 },
        )
    }
}
