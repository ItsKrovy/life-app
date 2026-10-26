package life.android.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

object BalanceComparisonCopy {
    private val dayFormat = DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US)

    fun date(value: String?): String = value?.let {
        runCatching { LocalDate.parse(it).format(dayFormat) }.getOrDefault(it)
    } ?: "—"

    fun fact(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String, cycle: Boolean): String {
        val balance = point.balance
        val current = comparison.currentBalance
        val gap = point.gap
        if (point.status != "available" || balance == null || current == null || gap == null) {
            return when (point.status) {
                "no_active_cycle" -> "Start a balance cycle to compare today with your history."
                "shorter_cycle" -> "The previous cycle ended before day ${point.cycleDay}. There is no matching cycle day to compare."
                "before_reset" -> "This date is before a planning-window reset. Its balance was not retained."
                else -> if (cycle) "No balance history for the matching day of a previous cycle yet."
                    else "No recorded balance cycle covers ${date(point.date)}."
            }
        }
        val relation = when {
            gap > 0 -> "higher than"
            gap < 0 -> "lower than"
            else -> "the same as"
        }
        return "You had an estimated ${Money.format(balance, currency)} on ${date(point.date)}, which is $relation today’s ${Money.format(current, currency)}."
    }

    fun potential(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String): String? {
        if (point.status != "available" || (point.gap ?: 0.0) <= 0) return null
        val days = point.zeroSpendDays ?: return "A zero-spend estimate needs a positive daily plan."
        val limit = if (point.exceedsCycle) " That exceeds the ${pluralDays(comparison.fullDaysLeft)} fully remaining in this cycle." else ""
        return "That gap equals about ${pluralDays(days)} of zero spending at your current ${Money.format(comparison.dailyPlan, currency)}/day plan.$limit Zero-spend days preserve cash; they don’t increase your current balance."
    }

    const val note = "Spending balances before unpaid bill holds. Past amounts are reconstructed from saved cycles through that day; later bank reconciliations or edits can affect them. For perspective only—no balances or transactions change."
}
